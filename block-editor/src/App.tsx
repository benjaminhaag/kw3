import {
    useLayoutEffect,
    useRef,
    useState,
} from 'react';

import { useEditorHost } from './useEditorHost';
import type { EditorSession } from './useEditorHost';

import {
    useCollaboration,
} from './useCollaboration';

import type {
    CollaborationSession,
    CollaborationStatus,
    InitialMetadata,
} from './useCollaboration';

import { ItemProvider } from './ItemContext';
import BlockEditor from './BlockEditor';
import { useDocumentMode } from './useDocumentMode';
import type { DocumentMode } from './documentMode';

const STATUS_LABELS: Record<CollaborationStatus, string> = {
    connecting: 'Connecting…',
    synchronizing: 'Synchronizing…',
    ready: 'Connected',
    disconnected: 'Disconnected – reconnecting…',
    recovery: 'Document recovery required',
    error: 'Collaboration error',
};

interface CollaborationStatusProps {
    status: CollaborationStatus;
    error: string | null;
    hasUnsyncedChanges: boolean;
}

interface MountedEditorSession {
    session: CollaborationSession;
    initialMetadata: InitialMetadata;
}

// Publishes the status bar's height as --kw-chrome-top: sticky content below
// it (the outline) starts there.
function useChromeHeight() {
    const ref = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        const element = ref.current;
        if (!element) return;
        const root = document.documentElement;
        const observer = new ResizeObserver(() => {
            root.style.setProperty('--kw-chrome-top', `${element.offsetHeight}px`);
        });
        observer.observe(element);
        return () => {
            observer.disconnect();
            root.style.removeProperty('--kw-chrome-top');
        };
    }, []);
    return ref;
}

function ConnectionStatus({
    status,
    error,
    hasUnsyncedChanges,
}: CollaborationStatusProps) {
    const ref = useChromeHeight();
    return (
        <div
            ref={ref}
            className="sticky top-0 z-10 border-b bg-background px-4 py-2 text-sm"
            role="status"
        >
            <div className="flex items-center gap-2">
                <span
                    className={
                        status === 'ready'
                            ? 'h-2 w-2 rounded-full bg-green-500'
                            : 'h-2 w-2 rounded-full bg-amber-500'
                    }
                />

                <span>{STATUS_LABELS[status]}</span>

                {hasUnsyncedChanges && (
                    <span className="text-muted-foreground">
                        – Unsynchronized changes
                    </span>
                )}
            </div>

            {error && (
                <div className="mt-1 text-destructive">
                    {error}
                </div>
            )}
        </div>
    );
}

function CollaborativeEditorSession({
    id,
    accessToken,
    theme,
    mode,
}: EditorSession & { mode: DocumentMode }) {
    const collaboration = useCollaboration(
        id,
        accessToken,
        mode,
    );

    const [editorSession, setEditorSession] =
        useState<MountedEditorSession | null>(null);

    useLayoutEffect(() => {
        document.documentElement.classList.toggle(
            'dark',
            theme === 'dark',
        );

        document.documentElement.style.colorScheme = theme;
    }, [theme]);

    useLayoutEffect(() => {
        if (
            collaboration.status !== 'ready' ||
            collaboration.session === null ||
            collaboration.initialMetadata === null
        ) {
            return;
        }

        const session = collaboration.session;
        const initialMetadata = collaboration.initialMetadata;

        setEditorSession(previous => {
            if (previous?.session === session) {
                return previous;
            }

            return {
                session,
                initialMetadata,
            };
        });
    }, [
        collaboration.status,
        collaboration.session,
        collaboration.initialMetadata,
    ]);

    const connectionStatus = (
        <ConnectionStatus
            status={collaboration.status}
            error={collaboration.error}
            hasUnsyncedChanges={
                collaboration.hasUnsyncedChanges
            }
        />
    );
    const editorReady = editorSession !== null &&
        editorSession.session === collaboration.session;

    return (
        <div>
            {/* With an editor, the status bar sits in the document column beside the outline. */}
            {!editorReady && connectionStatus}

            {editorSession === null && collaboration.status === 'error' && (
                <button type="button" className="px-4 py-2 underline" onClick={() => window.location.reload()}>
                    Reopen document from server
                </button>
            )}

            {editorReady && (
                    <ItemProvider
                        accessToken={accessToken}
                        theme={theme}
                    >
                        <BlockEditor
                            id={id}
                            mode={mode}
                            accessToken={accessToken}
                            theme={theme}
                            session={editorSession.session}
                            status={collaboration.status}
                            initialMetadata={
                                editorSession.initialMetadata
                            }
                            hasUnsyncedChanges={
                                collaboration.hasUnsyncedChanges
                            }
                            header={connectionStatus}
                        />
                    </ItemProvider>
                )}
        </div>
    );
}

function DocumentSession(session: EditorSession) {
    const documentMode = useDocumentMode(
        session.id,
        session.accessToken,
    );

    useLayoutEffect(() => {
        document.documentElement.classList.toggle(
            'dark',
            session.theme === 'dark',
        );
    }, [session.theme]);

    if (documentMode.status === 'loading') {
        return <div className="px-4 py-2 text-sm" role="status">Opening document…</div>;
    }

    if (documentMode.status === 'error') {
        return (
            <div className="px-4 py-2 text-sm" role="alert">
                {documentMode.error}{' '}
                <button type="button" className="underline" onClick={() => window.location.reload()}>
                    Try again
                </button>
            </div>
        );
    }

    return (
        <CollaborativeEditorSession
            {...session}
            mode={documentMode.mode}
        />
    );
}

export default function App() {
    const session = useEditorHost();

    if (!session) {
        return null;
    }

    return (
        <DocumentSession
            key={session.id}
            {...session}
        />
    );
}
