import { CITATION_FILTER } from '../citationMetadata';
import { ExplorerPicker } from './ExplorerPicker';

export function CitationPicker({ select, cancel, error }: {
    select: (id: string, signal: AbortSignal) => Promise<boolean>;
    cancel: () => void;
    error: string;
}) {
    return (
        <ExplorerPicker title="Select a source" filter={CITATION_FILTER}
            select={select} cancel={cancel} error={error} />
    );
}
