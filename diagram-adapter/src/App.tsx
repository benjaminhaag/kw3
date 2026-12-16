import { useLayoutEffect } from 'react';
import { DiagramEditor } from './DiagramEditor';
import { useEditorHost } from './useEditorHost';

export default function App() {
    const session = useEditorHost();
    const theme = session?.theme;

    useLayoutEffect(() => {
        for (const icon of document.querySelectorAll<HTMLLinkElement>('link[data-kw3-icon]')) {
            icon.href = icon.href.replace(
                /(?:-light)?(\.(?:ico|svg))$/,
                theme === 'dark' ? '$1' : '-light$1',
            );
        }
    }, [theme]);

    if (!session) {
        return null;
    }

    return (
        <DiagramEditor
            key={session.id}
            id={session.id}
            accessToken={session.accessToken}
            theme={session.theme}
        />
    );
}
