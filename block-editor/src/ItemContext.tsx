
import {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useRef,
    useState,
} from 'react';
import type { ReactNode } from 'react';
import { getEntry, getFileTypes } from './fileApi';
import type { FileTypeRegistry } from './fileApi';
import type { EditorTheme } from './protocol';
import type { OpenItem } from './itemLinks';
import {
    describeReferenceTargetProblem,
    getReferenceTargetProblem,
} from './itemReference';
import { openLinkedItem } from './useEditorHost';
import { CitationMetadata } from './citationMetadata';

const NOTICE_DURATION = 6_000;

interface ItemContextValue {
    accessToken: string;
    theme: EditorTheme;
    registry: FileTypeRegistry | null;
    loading: boolean;
    error: string | null;
    openItem: OpenItem;
    citations: CitationMetadata;
}

const ItemContext = createContext<ItemContextValue | null>(null);

interface ItemProviderProps {
    accessToken: string;
    theme: EditorTheme;
    children: ReactNode;
}

export function ItemProvider({
    accessToken,
    theme,
    children,
}: ItemProviderProps) {
    const accessTokenRef = useRef(accessToken);
    const [citations] = useState(() => new CitationMetadata(() => accessTokenRef.current));

    useEffect(() => {
        const timer = window.setInterval(citations.refreshVisible, 30_000);
        window.addEventListener('focus', citations.refreshVisible);
        document.addEventListener('visibilitychange', citations.refreshVisible);
        return () => {
            window.clearInterval(timer);
            window.removeEventListener('focus', citations.refreshVisible);
            document.removeEventListener('visibilitychange', citations.refreshVisible);
        };
    }, [citations]);

    const [registry, setRegistry] =
        useState<FileTypeRegistry | null>(null);

    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);

    useEffect(() => {
        accessTokenRef.current = accessToken;
    }, [accessToken]);

    useEffect(() => {
        if (!notice) {
            return;
        }

        const timer = window.setTimeout(() => setNotice(null), NOTICE_DURATION);

        return () => window.clearTimeout(timer);
    }, [notice]);

    // Check the target first, so a reference to a deleted or unreachable
    // document leaves the user here with a notice instead of a broken page.
    const openItem = useCallback<OpenItem>((id, newTab) => {
        getEntry(id, accessTokenRef.current).then(
            () => {
                setNotice(null);
                openLinkedItem(id, newTab);
            },
            error => setNotice(describeReferenceTargetProblem(
                getReferenceTargetProblem(error),
            )),
        );
    }, []);

    useEffect(() => {
        const controller = new AbortController();

        async function loadRegistry(): Promise<void> {
            try {
                const result = await getFileTypes(
                    accessTokenRef.current,
                    controller.signal,
                );

                if (!controller.signal.aborted) {
                    setRegistry(result);
                }
            } catch (error) {
                if (!controller.signal.aborted) {
                    setError(
                        error instanceof Error
                            ? error.message
                            : 'Failed to load file types',
                    );
                }
            } finally {
                if (!controller.signal.aborted) {
                    setLoading(false);
                }
            }
        }

        void loadRegistry();

        return () => {
            controller.abort();
        };
    }, []);

    return (
        <ItemContext.Provider
            value={{
                accessToken,
                theme,
                registry,
                loading,
                error,
                openItem,
                citations,
            }}
        >
            {children}

            {notice && (
                <div
                    role="alert"
                    className="fixed right-4 bottom-4 z-50 flex items-center gap-3 rounded-md border bg-popover px-4 py-2 text-sm text-popover-foreground shadow-md"
                >
                    <span>{notice}</span>
                    <button
                        type="button"
                        className="underline"
                        onClick={() => setNotice(null)}
                    >
                        Dismiss
                    </button>
                </div>
            )}
        </ItemContext.Provider>
    );
}

export function useItemContext(): ItemContextValue {
    const context = useContext(ItemContext);

    if (!context) {
        throw new Error(
            'useItemContext must be used within an ItemProvider',
        );
    }

    return context;
}
