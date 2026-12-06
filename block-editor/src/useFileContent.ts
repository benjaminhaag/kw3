import { useEffect, useRef, useState } from 'react';
import { loadFile } from './fileApi';
import type { FileContent } from './fileApi';

interface FileContentState {
    file: FileContent | null;
    loading: boolean;
    error: string | null;
}

export function useFileContent(
    id: string,
    accessToken: string,
): FileContentState {
    const accessTokenRef = useRef(accessToken);

    const [state, setState] = useState<FileContentState>({
        file: null,
        loading: true,
        error: null,
    });

    useEffect(() => {
        accessTokenRef.current = accessToken;
    }, [accessToken]);

    useEffect(() => {
        const controller = new AbortController();

        loadFile(id, accessTokenRef.current, controller.signal)
            .then((file) => {
                if (controller.signal.aborted) {
                    return;
                }

                setState({
                    file,
                    loading: false,
                    error: null,
                });
            })
            .catch((error: unknown) => {
                if (controller.signal.aborted) {
                    return;
                }

                setState({
                    file: null,
                    loading: false,
                    error: error instanceof Error
                        ? error.message
                        : 'Failed to load file',
                });
            });

        return () => {
            controller.abort();
        };
    }, [id]);

    return state;
}