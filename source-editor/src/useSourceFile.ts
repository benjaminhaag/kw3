import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { config } from './config';
import { FileError, readEtag, requestContent } from './fileApi';
import { parseSourceDocument, type SourceDocument } from './source';

type Status = 'saved' | 'saving' | 'paused' | 'error' | 'conflict';

export function useSourceFile(id: string, accessToken: string, invalid: boolean) {
    const [draft, setDraft] = useState<SourceDocument | null>(null);
    const [saved, setSaved] = useState<SourceDocument | null>(null);
    const [loadError, setLoadError] = useState('');
    const [status, setStatus] = useState<Status>('saved');
    const [saveError, setSaveError] = useState('');
    const [retryAt, setRetryAt] = useState(0);
    const [leave, setLeave] = useState<string | null>(null);
    const token = useRef(accessToken);
    const etag = useRef('');
    const lifetime = useRef<AbortController | null>(null);
    const writing = useRef(false);
    const conflict = useRef(false);
    const attempts = useRef(0);
    const discarding = useRef(false);

    const dirty = draft !== saved || invalid;
    useLayoutEffect(() => { token.current = accessToken; }, [accessToken]);

    useEffect(() => {
        const controller = new AbortController();
        lifetime.current = controller;

        async function load() {
            try {
                const response = await requestContent(id, token.current, controller.signal);
                const data = parseSourceDocument(await response.text());
                controller.signal.throwIfAborted();
                etag.current = readEtag(response);
                setDraft(data);
                setSaved(data);
            } catch (error) {
                if (!controller.signal.aborted) {
                    setLoadError(error instanceof SyntaxError ? 'The file contains invalid JSON.' :
                        error instanceof Error ? error.message : 'Failed to load source.');
                }
            }
        }

        void load();
        return () => controller.abort();
    }, [id]);

    const save = useCallback(async () => {
        const signal = lifetime.current?.signal;
        if (!signal || signal.aborted || !draft || !dirty || invalid ||
            writing.current || conflict.current || Date.now() < retryAt) return;

        writing.current = true;
        setStatus('saving');
        setSaveError('');
        try {
            const response = await requestContent(id, token.current, signal, {
                content: JSON.stringify(draft, null, 2) + '\n',
                etag: etag.current,
            });
            signal.throwIfAborted();
            etag.current = readEtag(response);
            void response.body?.cancel().catch(() => undefined);
            setSaved(draft);
            setStatus('saved');
            setRetryAt(0);
            attempts.current = 0;
        } catch (error) {
            if (signal.aborted) return;
            if (error instanceof FileError && error.status === 412) {
                conflict.current = true;
                setStatus('conflict');
                setSaveError('The source has changed on the server. Your draft is still open.');
            } else if (error instanceof FileError && error.status === 423) {
                const backoff = Math.min(30_000, 1_000 * 2 ** attempts.current++);
                setRetryAt(Date.now() + Math.min(Math.max(backoff, error.retryAfter), 30_000));
                setStatus('paused');
                setSaveError('Writes are temporarily locked. Retrying automatically.');
            } else {
                setStatus('error');
                setSaveError(error instanceof Error ? error.message : 'Failed to save source.');
            }
        } finally {
            writing.current = false;
        }
    }, [dirty, draft, id, invalid, retryAt]);

    useEffect(() => {
        if (!dirty || invalid || !['saved', 'paused'].includes(status)) return;
        const timer = window.setTimeout(() => void save(), Math.max(650, retryAt - Date.now()));
        return () => window.clearTimeout(timer);
    }, [dirty, invalid, retryAt, save, status]);

    useLayoutEffect(() => {
        const origin = new URLSearchParams(location.search).get('hostOrigin');
        if (!origin || !config.HOST_ORIGINS.includes(origin)) return;
        function handle(event: MessageEvent) {
            if (event.origin !== origin || event.source !== window.parent) return;
            const { action, requestId } = event.data ?? {};
            if (typeof requestId !== 'string') return;
            if (action === 'prepareLeave') setLeave(requestId);
            if (leave === requestId && action === 'cancelLeave') setLeave(null);
            if (leave === requestId && action === 'saveAndLeave') void save();
        }
        window.addEventListener('message', handle);
        return () => window.removeEventListener('message', handle);
    }, [leave, save]);

    useLayoutEffect(() => {
        if (!leave) return;
        const origin = new URLSearchParams(location.search).get('hostOrigin');
        if (!origin || !config.HOST_ORIGINS.includes(origin)) return;
        window.parent.postMessage({
            event: 'leaveStatus',
            requestId: leave,
            status: invalid ? 'error' : dirty && status === 'saved' ? 'dirty' : status,
        }, origin);
    }, [leave, dirty, invalid, status]);

    useEffect(() => {
        if (!dirty) return;
        function preventLeave(event: BeforeUnloadEvent) {
            if (discarding.current) return;
            event.preventDefault();
            event.returnValue = '';
        }
        window.addEventListener('beforeunload', preventLeave);
        return () => window.removeEventListener('beforeunload', preventLeave);
    }, [dirty]);

    function reload() {
        if (dirty && !window.confirm('Reload the source and discard unsaved changes in this tab?')) return;
        discarding.current = true;
        window.location.reload();
    }

    return { draft, setDraft, dirty, leave, loadError, status, saveError, save, reload };
}
