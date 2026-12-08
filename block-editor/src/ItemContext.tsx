
import {
    createContext,
    useContext,
    useEffect,
    useRef,
    useState,
} from 'react';
import type { ReactNode } from 'react';
import { getFileTypes } from './fileApi';
import type { FileTypeRegistry } from './fileApi';
import type { EditorTheme } from './protocol';

interface ItemContextValue {
    accessToken: string;
    theme: EditorTheme;
    registry: FileTypeRegistry | null;
    loading: boolean;
    error: string | null;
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

    const [registry, setRegistry] =
        useState<FileTypeRegistry | null>(null);

    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        accessTokenRef.current = accessToken;
    }, [accessToken]);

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
            }}
        >
            {children}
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
