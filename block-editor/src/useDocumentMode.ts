import { useEffect, useState } from 'react';
import { getEntry } from './fileApi';
import { documentModeFromType } from './documentMode';
import type { DocumentMode } from './documentMode';

export type DocumentModeState =
    | { status: 'loading' }
    | { status: 'ready'; mode: DocumentMode }
    | { status: 'error'; error: string };

export function useDocumentMode(id: string, accessToken: string): DocumentModeState {
    const [state, setState] = useState<DocumentModeState>({ status: 'loading' });
    const [token] = useState(accessToken);

    useEffect(() => {
        const controller = new AbortController();

        getEntry(id, token, controller.signal, 'no-store').then(
            entry => {
                const mode = entry.id === id
                    ? documentModeFromType(entry.type)
                    : undefined;

                setState(mode
                    ? { status: 'ready', mode }
                    : { status: 'error', error: 'This item cannot be opened in the block editor.' });
            },
            () => {
                if (!controller.signal.aborted) {
                    setState({ status: 'error', error: 'The document is not available.' });
                }
            },
        );

        return () => controller.abort();
    }, [id, token]);

    return state;
}
