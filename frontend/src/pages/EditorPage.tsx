import { EntryContext } from '@/entryContext';
import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { getEntry, type EntryMetadata } from '@/api/fileApi';
import { getFileType } from '@/lib/fileTypes';
import { EditorHost } from '@/components/Editors/EditorHost';
import { useReportEntryContext } from '@/properties/context';

export default function EditorPage() {
    const { id } = useParams();

    return <EditorPageContent key={id} id={id} />;
}

function EditorPageContent({ id }: { id: string | undefined }) {

    const [entry, setEntry] = useState<EntryMetadata | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!id) return;

        let cancelled = false;


        getEntry(id)
            .then(entry => {
                if (!cancelled) setEntry(entry);
            })
            .catch(error => {
                if (!cancelled) setError(error.message);
            });

        return () => {
            cancelled = true;
        };
    }, [id]);

    useReportEntryContext(id && entry && entry.id === id && !error ? {
        entry: { id: entry.id.toLowerCase(), type: entry.type }, verified: true, readOnly: false,
    } : null);

    if (!id) return <div>Missing document ID</div>;
    if (error) return <div>{error}</div>;
    if (!entry || entry.id !== id) return <div>Loading...</div>;

    if (entry.type === 'directory') {
        return <div>Not a file</div>;
    }

    const fileType = getFileType(entry.type);

    if (!fileType.editor) {
        return <div>No editor available</div>;
    }

    return (
        <EntryContext.Provider value={{
            directoryId: entry.parentId, selected: null, entry: { id, type: entry.type },
            verified: true, readOnly: false,
        }}>
            <EditorHost
                key={id}
                id={id}
                url={fileType.editor}
                guardChanges={['block', 'publication', 'diagram', 'cite'].includes(entry.type)}
            />
        </EntryContext.Provider>
    );
}
