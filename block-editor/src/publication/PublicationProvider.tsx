import { createAccessToken } from '../accessToken';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { ExplorerPicker } from '../components/ExplorerPicker';
import { getEntry } from '../fileApi';
import { useItemContext } from '../ItemContext';
import type { ResolveFileUrl } from '../blockRendering';
import { PublicationContext } from './PublicationContext';
import { PublicationNumberingProvider } from './PublicationNumbering';
import { PublicationSources } from './sources';
import { BLOCK_IMPORT, SOURCE_FILTER, isInputLine } from './structure';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyEditor = any;

const REFRESH_INTERVAL = 30_000;

export function PublicationProvider({
    editor,
    resolveFileUrl,
    children,
}: {
    editor: AnyEditor;
    resolveFileUrl: ResolveFileUrl;
    children: ReactNode;
}) {
    const { accessToken, theme, openItem } = useItemContext();
    const [token] = useState(() => createAccessToken(accessToken));
    const [sources] = useState(() => new PublicationSources(token.get));
    const [importTarget, setImportTarget] = useState<string | null>(null);
    const [pickerError, setPickerError] = useState('');

    useEffect(() => {
        token.set(accessToken);
    }, [accessToken, token]);

    // Same refresh policy as citation names: on activation and every
    // 30 seconds while visible. Unchanged sources are not downloaded again.
    useEffect(() => {
        const timer = window.setInterval(sources.refreshVisible, REFRESH_INTERVAL);
        window.addEventListener('focus', sources.refreshVisible);
        document.addEventListener('visibilitychange', sources.refreshVisible);

        return () => {
            window.clearInterval(timer);
            window.removeEventListener('focus', sources.refreshVisible);
            document.removeEventListener('visibilitychange', sources.refreshVisible);
            sources.dispose();
        };
    }, [sources]);

    const requestImport = useCallback((blockId: string) => {
        setPickerError('');
        setImportTarget(blockId);
    }, []);

    function closePicker(): void {
        setImportTarget(null);
    }

    async function importSource(id: string, signal: AbortSignal): Promise<boolean> {
        const target = importTarget;

        if (!target || !editor.isEditable) {
            return false;
        }

        try {
            const entry = await getEntry(id, token.get(), signal, 'no-store');
            if (signal.aborted || !editor.isEditable) return false;

            // The Explorer filter is only a convenience; the editor decides.
            if (entry.id !== id || entry.type !== 'block') {
                setPickerError('Only block documents can be imported.');
                return false;
            }

            // Like a slash menu item: the import replaces its input line, or
            // follows the block the menu was opened in.
            const block = { type: BLOCK_IMPORT, props: { fileId: entry.id } };
            const line = editor.getBlock(target);
            let inserted;

            if (line && isInputLine(line)) {
                inserted = editor.updateBlock(line, { ...block, content: [] });
            } else if (line) {
                [inserted] = editor.insertBlocks([block], line, 'after');
            } else {
                const last = editor.document[editor.document.length - 1];
                [inserted] = editor.insertBlocks([block], last, 'after');
            }

            editor.setTextCursorPosition(inserted, 'end');
            editor.focus();
            closePicker();
            return true;
        } catch (error) {
            if (signal.aborted) return false;
            setPickerError(error instanceof Error && error.message.includes('not available')
                ? error.message
                : 'The selected block document is not available.');
            return false;
        }
    }

    const value = useMemo(() => ({
        sources,
        theme,
        resolveFileUrl,
        openItem,
        requestImport,
    }), [sources, theme, resolveFileUrl, openItem, requestImport]);

    return (
        <PublicationContext.Provider value={value}>
            <PublicationNumberingProvider editor={editor} sources={sources}>
                {children}
            </PublicationNumberingProvider>
            {importTarget && (
                <ExplorerPicker
                    title="Import a block document"
                    filter={SOURCE_FILTER}
                    select={importSource}
                    cancel={closePicker}
                    error={pickerError}
                />
            )}
        </PublicationContext.Provider>
    );
}
