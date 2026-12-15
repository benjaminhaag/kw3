import { createContext, useContext } from 'react';
import type { FileTypeRegistry } from './fileApi';
import type { EditorTheme } from './protocol';
import type { OpenItem } from './itemLinks';
import type { CitationMetadata } from './citationMetadata';

interface ItemContextValue {
    accessToken: string;
    theme: EditorTheme;
    registry: FileTypeRegistry | null;
    loading: boolean;
    error: string | null;
    openItem: OpenItem;
    citations: CitationMetadata;
}

export const ItemContext = createContext<ItemContextValue | null>(null);

export function useItemContext(): ItemContextValue {
    const context = useContext(ItemContext);

    if (!context) {
        throw new Error(
            'useItemContext must be used within an ItemProvider',
        );
    }

    return context;
}
