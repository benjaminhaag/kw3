import { DrawioEditor } from './DrawioEditor';
import { useEditorHost } from './useEditorHost';

export default function App() {
    const session = useEditorHost();

    if (!session) {
        return null;
    }

    return (
        <DrawioEditor
            key={session.id}
            id={session.id}
            accessToken={session.accessToken}
            theme={session.theme}
        />
    );
}