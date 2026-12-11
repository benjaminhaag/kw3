
async function fileApiFetch(path, options = {}) {
    const accessToken = window.KW3_ACCESS_TOKEN;

    if(!accessToken) {
        throw new Error('Missing access token');
    }

    const headers = new Headers(options.headers);

    headers.set('Authorization', `Bearer ${accessToken}`);

    console.debug('[File API]', {
        path,
        method: options.method || 'GET',
        ifMatch: headers.get('If-Match'),
        contentType: headers.get('Content-Type'),
        hasAuthorization: headers.has('Authorization')
    })

    return fetch(window.FILE_API_URL + path, {
        ...options,
        headers
    });
}

window.configureFileProvider = function(file)
{
    file.kw3Invalidate = function(removed)
    {
        this.kw3RestoreConflict = true;
        const event = removed ? 'kw3-document-removed' : 'kw3-document-restored';
        window.parent.postMessage(JSON.stringify({ event }), window.KW3_FRONTEND_ORIGIN);
    };

    file.getDescriptorEtag = function(descriptor)
    {
        return (descriptor || this.getDescriptor()).etag;
    };

    file.setDescriptorEtag = function(descriptor, etag)
    {
        descriptor.etag = etag;
    };

    file.getDescriptorRevisionId = function(descriptor)
    {
        return this.getDescriptorEtag(descriptor);
    };

    file.setDescriptorRevisionId = function(descriptor, revision)
    {
        this.setDescriptorEtag(descriptor, revision);
    };

    file.getLastModifiedDate = function()
    {
        return new Date(this.getDescriptor().modifiedDate);
    };

    file.getId = function()
    {
        return this.getDescriptor().id;
    };

    file.getTitle = function()
    {
        return this.getDescriptor().name;
    };

    file.loadDescriptor = function(success, error)
    {
        fileApiFetch('/files/' + this.getId())
            .then(res => {
                if (!res.ok)
                {
                    throw new Error('HTTP ' + res.status);
                }

                return res.json().then(descriptor => {
                    if ((descriptor.restoreEpoch || 'none') !== (this.getDescriptor().restoreEpoch || 'none')) {
                        this.kw3Invalidate(false);
                        throw new Error('This document was restored.');
                    }
                    return descriptor;
                });
            })
            .then(success)
            .catch(error);
    };

    file.getLatestVersion = function(success, error)
    {
        fileApiFetch('/files/' + this.getId() + '/content')
            .then(async res => {
                if (!res.ok)
                {
                    throw new Error('HTTP ' + res.status);
                }

                const header = res.headers.get('X-File-Descriptor');

                if (!header)
                {
                    throw new Error('Missing file descriptor');
                }

                const descriptor = JSON.parse(
                    decodeURIComponent(header)
                );
                if ((descriptor.restoreEpoch || 'none') !== (this.getDescriptor().restoreEpoch || 'none')) {
                    this.kw3Invalidate(false);
                    throw new Error('This document was restored.');
                }

                const xml = await res.text();

                const latestFile = new EmbedFile(
                    this.ui,
                    xml,
                    descriptor
                );

                configureFileProvider(latestFile);

                success(latestFile);
            })
            .catch(error);
    };

    file.persistFile = async function(xml, expectedEtag)
    {
        const res = await fileApiFetch(
            '/files/' + this.getId() + '/content',
            {
                method: 'PUT',
                headers: {
                    'Content-Type': 'application/octet-stream',
                    'If-Match': '"' + expectedEtag + '"'
                },
                body: xml
            }
        );

        if (res.status === 412)
        {
            const result = await res.json();

            return {
                restored: result.code === 'DOCUMENT_RESTORED',
                conflict: true,
                descriptor: result.descriptor
            };
        }
        if (res.status === 404)
        {
            return { removed: true };
        }

        if (res.status === 423 &&
            (await res.json().catch(() => null))?.code === 'WRITE_LOCKED')
        {
            return { locked: true };
        }

        if (!res.ok)
        {
            throw new Error('HTTP ' + res.status);
        }

        return {
            conflict: false,
            descriptor: await res.json()
        };
    };

    file.save = function(revision, success, error, unloading, overwrite)
    {
        DrawioFile.prototype.save.call(
            this,
            revision,
            () => this.saveFile(
                null, revision, success, error, unloading, overwrite
            ),
            error,
            unloading,
            overwrite
        );
    };

    file.saveFile = function(
        _title, revision, success, error, _unloading, _overwrite
    )
    {
        if (this.kw3RestoreConflict)
        {
            error?.({ message: 'Reopen this document before saving.' });
            return;
        }
        if (this.savingFile)
        {
            error?.({
                code: App.ERROR_BUSY,
                message: 'File is already being saved'
            });

            return;
        }

        this.beginSave();
        let retryDelay = 1000;
        let retryTimer;
        let cancelled = false;
        let refreshData = false;

        const cancelRetry = () => {
            cancelled = true;
            window.clearTimeout(retryTimer);
            this.savingFile = false;
        };
        window.addEventListener('pagehide', cancelRetry, { once: true });

        const fail = (err) => {
            window.removeEventListener('pagehide', cancelRetry);
            this.savingFile = false;
            error?.(err);
        };

        const persist = async () => {
            if (this.kw3RestoreConflict)
            {
                fail({ message: 'Reopen this document before saving.' });
                return;
            }
            if (cancelled || this.ui.getCurrentFile() !== this)
            {
                cancelRetry();
                window.removeEventListener('pagehide', cancelRetry);
                return;
            }
            try
            {
                const previousDescriptor = this.getDescriptor();
                if (refreshData)
                {
                    this.updateFileData();
                    this.setShadowModified(false);
                }
                const xml = this.getData();

                this.sync?.fileSaving();

                const result = await this.persistFile(
                    xml,
                    this.getDescriptorEtag(previousDescriptor)
                );
                if (cancelled) return;

                if (result.locked)
                {
                    refreshData = true;
                    window.parent.postMessage(JSON.stringify({ event: 'kw3-write-locked' }), window.KW3_FRONTEND_ORIGIN);
                    retryTimer = window.setTimeout(persist, retryDelay);
                    retryDelay = Math.min(retryDelay * 2, 30000);
                    return;
                }

                if (result.restored || result.removed)
                {
                    this.kw3Invalidate(result.removed);
                    fail({ message: result.removed ? 'This document was removed.' : 'This document was restored. Reopen it before saving.' });
                    return;
                }
                if (this.kw3RestoreConflict)
                {
                    fail({ message: 'Reopen this document before saving.' });
                    return;
                }

                if (result.conflict)
                {
                    this.savingFile = false;

                    this.handleSaveConflict(
                        null,
                        () => {
                            this.setShadowModified(false);
                            persist();
                        },
                        fail
                    );

                    return;
                }

                this.endSave();
                window.removeEventListener('pagehide', cancelRetry);

                this.ui.editor.setModified(this.isModified())

                if (revision)
                {
                    this.lastAutosaveRevision = Date.now();
                }

                this.setDescriptor({ ...result.descriptor, restoreEpoch: previousDescriptor.restoreEpoch });
                window.parent.postMessage(JSON.stringify({ event: 'kw3-write-saved' }), window.KW3_FRONTEND_ORIGIN);

                this.fileSaved(
                    xml,
                    previousDescriptor,
                    () => {
                        this.contentChanged();
                        success?.(result.descriptor);
                    },
                    fail
                );
            }
            catch (err)
            {
                fail(err);
            }
        };

        persist();
    };
};

window.addEventListener('message', function(event)
{
    if (event.origin !== window.KW3_FRONTEND_ORIGIN || event.source !== window.parent) return;
    let message;
    try { message = JSON.parse(event.data); } catch { return; }
    if (!['kw3-prepare-leave', 'kw3-save-and-leave'].includes(message.action)) return;
    const file = window.kw3ActiveFile;
    const send = status => window.parent.postMessage(JSON.stringify({
        event: 'kw3-leave-status', requestId: message.requestId, status
    }), window.KW3_FRONTEND_ORIGIN);
    if (!file) return send('saved');
    if (!file.isModified() && !file.savingFile) return send('saved');
    if (file.kw3RestoreConflict) return send('conflict');
    if (file.savingFile) return send('dirty');
    if (message.action === 'kw3-prepare-leave') return send('dirty');
    file.save(false, () => send(file.isModified() ? 'dirty' : 'saved'), () => send('error'));
});
