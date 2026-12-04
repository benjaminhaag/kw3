
async function fileApiFetch(path, options = {}) {
    const accessToken = window.KW3_ACCESS_TOKEN;

    if(!accessToken) {
        throw new Error('Missing access token');
    }

    console.debug('[File API] Options headers:', options.headers);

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

                return res.json();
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
                conflict: true,
                descriptor: result.descriptor
            };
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
        if (this.savingFile)
        {
            error?.({
                code: App.ERROR_BUSY,
                message: 'File is already being saved'
            });

            return;
        }

        this.beginSave();

        const fail = (err) => {
            this.savingFile = false;
            error?.(err);
        };

        const persist = async () => {
            try
            {
                const previousDescriptor = this.getDescriptor();
                const xml = this.getData();

                this.sync?.fileSaving();

                const result = await this.persistFile(
                    xml,
                    this.getDescriptorEtag(previousDescriptor)
                );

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

                this.ui.editor.setModified(this.isModified())

                if (revision)
                {
                    this.lastAutosaveRevision = Date.now();
                }

                this.setDescriptor(result.descriptor);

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
}