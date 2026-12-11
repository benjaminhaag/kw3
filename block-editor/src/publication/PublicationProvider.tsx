import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ExplorerPicker } from '../components/ExplorerPicker';
import { getEntry } from '../fileApi';
import { useItemContext } from '../ItemContext';
import type { ResolveFileUrl } from '../blockRendering';
import { PublicationContext } from './PublicationContext';
import { PublicationSources } from './sources';
import { BLOCK_IMPORT, SOURCE_FILTER, isInputLine, isSourceName } from './structure';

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
    const accessTokenRef = useRef(accessToken);
    const [sources] = useState(() => new PublicationSources(() => accessTokenRef.current));
    const [importTarget, setImportTarget] = useState<string | null>(null);
    const [pickerError, setPickerError] = useState('');

    useEffect(() => {
        accessTokenRef.current = accessToken;
    }, [accessToken]);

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

    async function importSource(id: string): Promise<void> {
        const target = importTarget;

        if (!target || !editor.isEditable) {
            return;
        }

        try {
            const entry = await getEntry(id, accessTokenRef.current, undefined, 'no-store');

            // The Explorer filter is only a convenience; the editor decides.
            if (entry.type !== 'file' || !isSourceName(entry.name)) {
                setPickerError('Only block documents can be imported.');
                return;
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
        } catch (error) {
            setPickerError(error instanceof Error && error.message.includes('not available')
                ? error.message
                : 'The selected block document is not available.');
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
            {children}
            {importTarget && (
                <ExplorerPicker
                    title="Import a block document"
                    filter={SOURCE_FILTER}
                    select={id => void importSource(id)}
                    cancel={closePicker}
                    error={pickerError}
                />
            )}
        </PublicationContext.Provider>
    );
}
