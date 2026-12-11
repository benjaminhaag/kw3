import { createContext, useCallback, useContext, useSyncExternalStore } from 'react';
import type { ResolveFileUrl } from '../blockRendering';
import type { OpenItem } from '../itemLinks';
import type { EditorTheme } from '../protocol';
import type { PublicationSources, SourceState } from './sources';

export interface PublicationContextValue {
    sources: PublicationSources;
    theme: EditorTheme;
    resolveFileUrl: ResolveFileUrl;
    openItem: OpenItem;
    // Opens the import picker for the slash menu line with this block ID.
    requestImport: (blockId: string) => void;
}

export const PublicationContext =
    createContext<PublicationContextValue | null>(null);

export function usePublication(): PublicationContextValue {
    const context = useContext(PublicationContext);

    if (!context) {
        throw new Error('usePublication must be used within publication mode');
    }

    return context;
}

export function useSource(fileId: string): SourceState {
    const { sources } = usePublication();
    const subscribe = useCallback(
        (listener: () => void) => sources.subscribe(fileId, listener),
        [sources, fileId],
    );
    const getSnapshot = useCallback(() => sources.get(fileId), [sources, fileId]);

    return useSyncExternalStore(subscribe, getSnapshot);
}
