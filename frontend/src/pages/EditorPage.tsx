import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { getEntry, type EntryMetadata } from '@/api/fileApi';
import { getFileType } from '@/lib/fileTypes';
import { DrawioEditor } from '@/components/Editors/DrawioEditor';

export default function EditorPage() {
    const { id } = useParams();

    const [entry, setEntry] = useState<EntryMetadata | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!id) return;

        let cancelled = false;

        setEntry(null);
        setError(null);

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

    if (!id) return <div>Missing document ID</div>;
    if (error) return <div>{error}</div>;
    if (!entry || entry.id !== id) return <div>Loading...</div>;

    if (entry.type !== 'file') {
        return <div>Not a file</div>;
    }

    const fileType = getFileType(entry.name);

    switch (fileType.editor) {
        case 'drawio':
            return <DrawioEditor key={id} id={id} />;

        default:
            return <div>No editor available</div>;
    }
}