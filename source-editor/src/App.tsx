import { SourceEditor } from './SourceEditor';
import { useEditorHost } from './useEditorHost';

export default function App() {
    const session = useEditorHost();

    if (!session) {
        return null;
    }

    return (
        <SourceEditor
            key={session.id}
            id={session.id}
            accessToken={session.accessToken}
            theme={session.theme}
        />
    );
}