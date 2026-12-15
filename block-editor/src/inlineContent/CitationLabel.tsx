import { useCallback, useSyncExternalStore } from 'react';
import { citationId } from '../citationMetadata';
import { useItemContext } from '../ItemContext';
import { createItemUrl } from '../itemUrl';

export function CitationLabel({ fileId }: { fileId: string }) {
    const { citations } = useItemContext();
    const id = citationId(fileId);
    const subscribe = useCallback((listener: () => void) =>
        id ? citations.subscribe(id, listener) : () => {}, [citations, id]);
    const getSnapshot = useCallback(() =>
        id ? citations.get(id) : 'unresolved', [citations, id]);
    const value = useSyncExternalStore(subscribe, getSnapshot);

    if (typeof value !== 'string' && id) {
        return <>[<a className="kw-citation-link" href={createItemUrl(id)}>{value.label}</a>]</>;
    }
    if (value === 'loading') return <>[Loading source...]</>;
    if (value === 'error' && id) {
        return <>[<button type="button" className="kw-citation-link" onClick={() => citations.refresh(id)}>
            Source unavailable. Retry
        </button>]</>;
    }
    return <span title={fileId}>[Unresolved citation]</span>;
}
