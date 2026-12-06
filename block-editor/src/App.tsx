
import BlockEditor from './BlockEditor';
import { useEditorHost } from './useEditorHost';
import { useFileContent } from './useFileContent';
import type { EditorTheme } from './protocol';
import { ItemProvider } from './ItemContext';

interface EditorSessionProps {
    id: string;
    accessToken: string;
    theme: EditorTheme;
}

function EditorSession({
    id,
    accessToken,
    theme,
}: EditorSessionProps) {
    const { file, loading, error } = useFileContent(
        id,
        accessToken,
    );

    if (loading) {
        return <div>Loading document...</div>;
    }

    if (error || !file) {
        return <div>{error ?? 'Failed to load document'}</div>;
    }

    return (
        <ItemProvider
            accessToken={accessToken}
            theme={theme}
        >
            <BlockEditor
                id={id}
                accessToken={accessToken}
                theme={theme}
                file={file}
            />
        </ItemProvider>
    );
}

export default function App() {
    const session = useEditorHost();

    if (!session) {
        return null;
    }

    return <EditorSession {...session} />;
}
