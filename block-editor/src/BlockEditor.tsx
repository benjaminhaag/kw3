import '@blocknote/core/fonts/inter.css';
import '@blocknote/shadcn/style.css';
import 'katex/dist/katex.min.css';

import {
    useCallback,
    useLayoutEffect,
    useMemo,
} from 'react';

import type { Doc } from 'yjs';

import {
    FilePanelController,
    FormattingToolbarController,
    useCreateBlockNote,
} from '@blocknote/react';

import {
    withCollaboration,
    yDocToBlocks,
} from '@blocknote/core/yjs';

import { BlockNoteView } from '@blocknote/shadcn';

import { schema } from './schema';
import { restrictNesting } from './extensions/restrictNesting';
import { syntaxHighlighting } from './extensions/syntaxHighlighting';
import { inlineMathNavigation } from './extensions/inlineMathNavigation';

import { EditorFormattingToolbar } from './EditorFormattingToolbar';
import { EditorSlashMenu } from './EditorSlashMenu';
import { EditorFilePanel } from './components/EditorFilePanel';

import type { EditorTheme } from './protocol';

import {
    DOCUMENT_FRAGMENT,
} from './useCollaboration';

import type {
    CollaborationSession,
    CollaborationStatus,
    InitialMetadata,
} from './useCollaboration';

import { useItemResolver } from './useItemResolver';
import { useAutosave } from './useAutosave';
import { SaveStatus } from './saveStatus';
import { SaveReceipts } from './saveReceipts';

import {
    createDocumentSnapshot,
    verifySnapshotContent,
} from './documentSnapshot';

import type {
    CausalDocumentSnapshot,
} from './documentSnapshot';

interface BlockEditorProps {
    id: string;
    accessToken: string;
    theme: EditorTheme;
    session: CollaborationSession;
    status: CollaborationStatus;
    initialMetadata: InitialMetadata;
    hasUnsyncedChanges: boolean;
}

function createCollaborationUser(clientId: number) {
    return {
        name: `User ${clientId.toString(16).slice(-4)}`,
        color: `hsl(${clientId % 360}, 70%, 45%)`,
    };
}

export default function BlockEditor({
    id,
    accessToken,
    theme,
    session,
    status,
    initialMetadata,
    hasUnsyncedChanges,
}: BlockEditorProps) {
    const resolveFileUrl = useItemResolver(
        accessToken,
        theme,
    );

    const editor = useCreateBlockNote(
        withCollaboration({
            schema,
            resolveFileUrl,

            extensions: [
                restrictNesting,
                syntaxHighlighting,
                inlineMathNavigation,
            ],

            collaboration: {
                fragment: session.document.getXmlFragment(
                    DOCUMENT_FRAGMENT,
                ),

                provider: {
                    awareness:
                        session.provider.awareness ?? undefined,
                },

                user: createCollaborationUser(
                    session.document.clientID,
                ),

                showCursorLabels: 'activity',
            },
        }),
        [session],
    );

    const receipts = useMemo(() => {
        return new SaveReceipts(session.document);
    }, [session]);

    const serializeDocument = useCallback((
        document: Doc,
    ): string => {
        return JSON.stringify(
            yDocToBlocks(
                editor,
                document,
                DOCUMENT_FRAGMENT,
            ),
        );
    }, [editor]);

    const captureSnapshot = useCallback(
        (): CausalDocumentSnapshot => {
            const content = serializeDocument(
                session.document,
            );

            return createDocumentSnapshot(
                session.document,
                content,
            );
        },
        [session, serializeDocument],
    );

    const verifySnapshot = useCallback((
        snapshot: CausalDocumentSnapshot,
    ): boolean => {
        return verifySnapshotContent(
            session.document,
            snapshot,
            serializeDocument,
        );
    }, [session, serializeDocument]);

    const canPersist = useCallback((): boolean => {
        return (
            status === 'ready' &&
            session.provider.isAuthenticated &&
            session.provider.isSynced &&
            !session.provider.hasUnsyncedChanges
        );
    }, [session, status]);

    const canSave =
        status === 'ready' &&
        !hasUnsyncedChanges;

    const {
        scheduleSave,
        retrySave,
        status: saveStatus,
        lastSavedAt,
        hasUnsavedChanges,
    } = useAutosave(
        id,
        accessToken,
        {
            initialMetadata,
            enabled: canSave,
            canPersist,
            captureSnapshot,
            verifySnapshot,
            receipts,
        },
    );

    useLayoutEffect(() => {
        document.documentElement.classList.toggle(
            'dark',
            theme === 'dark',
        );

        document.documentElement.style.colorScheme = theme;
    }, [theme]);

    useLayoutEffect(() => {
        const fragment =
            session.document.getXmlFragment(
                DOCUMENT_FRAGMENT,
            );

        const handleChange = (): void => {
            scheduleSave();
        };

        fragment.observeDeep(handleChange);

        return () => {
            fragment.unobserveDeep(handleChange);
        };
    }, [session, scheduleSave]);

    return (
        <div>
            <SaveStatus
                status={saveStatus}
                lastSavedAt={lastSavedAt}
                hasUnsavedChanges={hasUnsavedChanges}
                onRetry={retrySave}
                canRetry={canSave}
            />

            <BlockNoteView
                editor={editor}
                theme={theme}
                editable={
                    status === 'ready' &&
                    saveStatus !== 'conflict'
                }
                formattingToolbar={false}
                slashMenu={false}
                filePanel={false}
            >
                <FormattingToolbarController
                    formattingToolbar={EditorFormattingToolbar}
                />

                <EditorSlashMenu />

                <FilePanelController
                    filePanel={EditorFilePanel}
                />
            </BlockNoteView>
        </div>
    );
}