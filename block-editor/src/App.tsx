import {
    useLayoutEffect,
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

function ConnectionStatus({
    status,
    error,
    hasUnsyncedChanges,
}: CollaborationStatusProps) {
    return (
        <div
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
}: EditorSession) {
    const collaboration = useCollaboration(
        id,
        accessToken,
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

    return (
        <div>
            <ConnectionStatus
                status={collaboration.status}
                error={collaboration.error}
                hasUnsyncedChanges={
                    collaboration.hasUnsyncedChanges
                }
            />

            {editorSession === null && collaboration.status === 'error' && (
                <button type="button" className="px-4 py-2 underline" onClick={() => window.location.reload()}>
                    Reopen document from server
                </button>
            )}

            {editorSession !== null &&
                editorSession.session === collaboration.session && (
                    <ItemProvider
                        accessToken={accessToken}
                        theme={theme}
                    >
                        <BlockEditor
                            id={id}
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
                        />
                    </ItemProvider>
                )}
        </div>
    );
}

export default function App() {
    const session = useEditorHost();

    if (!session) {
        return null;
    }

    return (
        <CollaborativeEditorSession
            key={session.id}
            {...session}
        />
    );
}
