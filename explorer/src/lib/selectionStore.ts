import type { ExplorerEntry } from '@/protocol';

export function createSelectionStore() {
    let selected: ExplorerEntry | null = null;
    const listeners = new Set<() => void>();

    return {
        getSnapshot(): ExplorerEntry | null {
            return selected;
        },

        subscribe(listener: () => void): () => void {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },

        set(entry: ExplorerEntry | null): void {
            if (selected?.id === entry?.id &&
                selected?.type === entry?.type) return;

            selected = entry;

            for (const listener of listeners) {
                listener();
            }
        },
    };
}
