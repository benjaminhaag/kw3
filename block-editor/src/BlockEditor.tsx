import '@blocknote/core/fonts/inter.css';
import '@blocknote/shadcn/style.css';
import 'katex/dist/katex.min.css';

import {
    useCallback,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import type { ReactNode } from 'react';

import type { Doc } from 'yjs';

import {
    FilePanelController,
    FormattingToolbarController,
    LinkToolbarController,
    useCreateBlockNote,
} from '@blocknote/react';

import {
    withCollaboration,
    yDocToBlocks,
} from '@blocknote/core/yjs';

import { BlockNoteView } from '@blocknote/shadcn';

import { restrictNesting } from './extensions/restrictNesting';
import { syntaxHighlighting } from './extensions/syntaxHighlighting';
import { inlineMathNavigation } from './extensions/inlineMathNavigation';

import { EditorFormattingToolbar } from './EditorFormattingToolbar';
import { EditorSlashMenu } from './EditorSlashMenu';
import { EditorFilePanel } from './components/EditorFilePanel';
import { BlockOutline, OutlineLayout, PublicationOutline } from './outline/Outline';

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
import { useItemContext } from './ItemContext';
import { captureItemLinks } from './itemLinks';
import { blockContentOptions } from './blockRendering';
import type { DocumentMode } from './documentMode';
import { publicationDictionary, publicationSchema } from './publication/schema';
import { publicationStructure } from './publication/publicationStructure';
import { PublicationProvider } from './publication/PublicationProvider';
import { PublicationView } from './publication/PublicationView';
import { serializePublication } from './publication/structure';
import { ItemLinkToolbar } from './ItemLinkToolbar';
import { useAutosave } from './useAutosave';
import { SaveStatus } from './saveStatus';
import { SaveReceipts } from './saveReceipts';
import { config } from './config';

import {
    createDocumentSnapshot,
    verifySnapshotContent,
} from './documentSnapshot';

import type {
    CausalDocumentSnapshot,
} from './documentSnapshot';

interface BlockEditorProps {
    id: string;
    mode: DocumentMode;
    accessToken: string;
    theme: EditorTheme;
    session: CollaborationSession;
    status: CollaborationStatus;
    initialMetadata: InitialMetadata;
    hasUnsyncedChanges: boolean;
    /** The frame's status bar, at the top of the document column beside the outline. */
    header?: ReactNode;
}

function getUsername(accessToken: string): string | undefined {
    try {
        const payload = accessToken.split('.')[1];

        if (!payload) {
            return undefined;
        }

        const base64 = payload
            .replace(/-/g, '+')
            .replace(/_/g, '/');

        const padded = base64.padEnd(
            Math.ceil(base64.length / 4) * 4,
            '=',
        );

        const bytes = Uint8Array.from(
            atob(padded),
            char => char.charCodeAt(0),
        );

        const claims = JSON.parse(
            new TextDecoder().decode(bytes),
        );

        return typeof claims.preferred_username === 'string' &&
            claims.preferred_username.trim()
            ? claims.preferred_username.trim()
            : undefined;
    } catch {
        return undefined;
    }
}

function createCollaborationUser(
    clientId: number,
    accessToken: string,
) {
    return {
        name: getUsername(accessToken) ??
            `User ${clientId.toString(16).slice(-4)}`,
        color: `hsl(${clientId % 360}, 70%, 45%)`,
    };
}

export default function BlockEditor({
    id,
    mode,
    accessToken,
    theme,
    session,
    status,
    initialMetadata,
    hasUnsyncedChanges,
    header,
}: BlockEditorProps) {
    const resolveFileUrl = useItemResolver(
        accessToken,
        theme,
    );

    const { openItem } = useItemContext();

    // The mode is fixed for the session. Publication mode has its own schema
    // and structural validation; block mode is unchanged.
    const modeOptions = mode === 'publication'
        ? {
            schema: publicationSchema,
            extensions: [publicationStructure],
            dictionary: publicationDictionary,
        }
        : {
            ...blockContentOptions(resolveFileUrl, openItem),
            extensions: [
                restrictNesting,
                syntaxHighlighting,
                inlineMathNavigation,
            ],
        };

    const editor = useCreateBlockNote(
        withCollaboration({
            // Typed with the block schema; publication mode only uses the
            // editor through untyped structural operations.
            ...(modeOptions as ReturnType<typeof blockContentOptions> & {
                extensions: typeof restrictNesting[];
            }),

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
                    accessToken,
                ),

                showCursorLabels: 'activity',
            },
        }),
        [session],
    );

    useEffect(() => captureItemLinks(openItem), [openItem]);

    const receipts = useMemo(() => {
        return new SaveReceipts(session.document);
    }, [session]);

    const serializeDocument = useCallback((
        document: Doc,
    ): string => {
        const blocks = yDocToBlocks(
            editor,
            document,
            DOCUMENT_FRAGMENT,
        );

        // Input lines are editor state, not publication content.
        return JSON.stringify(
            mode === 'publication'
                ? serializePublication(blocks)
                : blocks,
        );
    }, [editor, mode]);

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

    const canSave =
        status === 'ready' &&
        !hasUnsyncedChanges;

    const [downloadError, setDownloadError] = useState(false);

    function downloadDraft() {
        try {
            const content = serializeDocument(session.document);
            const url = URL.createObjectURL(
                new Blob([content], { type: 'application/json' }),
            );
            try {
                const link = document.createElement('a');
                link.href = url;
                link.download = `${id}-recovered.${mode}`;
                link.click();
                setDownloadError(false);
            } finally {
                window.setTimeout(() => URL.revokeObjectURL(url), 1000);
            }
        } catch {
            setDownloadError(true);
        }
    }

    const {
        scheduleSave,
        retrySave,
        isPending,
        status: saveStatus,
        lastSavedAt,
        hasUnsavedChanges,
    } = useAutosave(
        id,
        accessToken,
        {
            initialMetadata,
            enabled: canSave,
            writableGeneration: session.writableGeneration,
            requireRecovery: session.requireRecovery,
            captureSnapshot,
            verifySnapshot,
            receipts,
        },
    );

    const [leaveRequest, setLeaveRequest] = useState<string | null>(null);
    const activeLeave = useRef<string | null>(null);
    const editable = status === 'ready' && saveStatus !== 'conflict' && leaveRequest === null;

    useLayoutEffect(() => {
        const hostOrigin = new URLSearchParams(location.search).get('hostOrigin');
        if (!hostOrigin || !config.HOST_ORIGINS.includes(hostOrigin)) return;
        const handleLeave = (event: MessageEvent) => {
            if (event.origin !== hostOrigin || event.source !== window.parent) return;
            const { action, requestId } = event.data ?? {};
            if (typeof requestId !== 'string') return;
            if (action === 'prepareLeave') {
                editor.isEditable = false;
                activeLeave.current = requestId;
                setLeaveRequest(requestId);
            } else if (activeLeave.current === requestId && action === 'cancelLeave') {
                activeLeave.current = null;
                setLeaveRequest(null);
            } else if (activeLeave.current === requestId && action === 'saveAndLeave') {
                retrySave();
            }
        };
        window.addEventListener('message', handleLeave);
        return () => window.removeEventListener('message', handleLeave);
    }, [editor, retrySave]);

    useLayoutEffect(() => {
        if (!leaveRequest || activeLeave.current !== leaveRequest) return;
        const hostOrigin = new URLSearchParams(location.search).get('hostOrigin');
        if (!hostOrigin || !config.HOST_ORIGINS.includes(hostOrigin)) return;
        const result = status === 'recovery' ? 'conflict' :
            status === 'error' ? 'error' :
            !isPending() && !session.provider.hasUnsyncedChanges ? 'saved' :
            saveStatus === 'saved' || saveStatus === 'checking' ? 'dirty' : saveStatus;
        window.parent.postMessage({
            event: 'leaveStatus',
            requestId: leaveRequest,
            status: result,
        }, hostOrigin);
    }, [leaveRequest, saveStatus, status, isPending, session, hasUnsyncedChanges]);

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

    const notices = (
        <>
            <SaveStatus
                status={saveStatus}
                lastSavedAt={lastSavedAt}
                hasUnsavedChanges={hasUnsavedChanges}
                onRetry={retrySave}
                canRetry={canSave}
            />

            {(status === 'recovery' || status === 'error' ||
                saveStatus === 'conflict' || saveStatus === 'error' || saveStatus === 'restored' ||
                (status === 'disconnected' && hasUnsavedChanges)) && (
                <div className="flex items-center gap-3 px-4 py-2 text-sm">
                    <button type="button" className="underline" onClick={downloadDraft}>
                        Download draft (.{mode})
                    </button>
                    {(status === 'recovery' || status === 'error' || saveStatus === 'restored') && (
                        <button type="button" className="underline" onClick={() => {
                            if (!hasUnsavedChanges || window.confirm('Reopen and discard unsaved changes in this tab?')) {
                                window.location.reload();
                            }
                        }}>
                            Reopen document from server
                        </button>
                    )}
                    {downloadError && <span role="alert">Draft download failed. Try again.</span>}
                </div>
            )}
        </>
    );

    // The outline is derived from the rendered document; it never writes to it.
    if (mode === 'publication') {
        return (
            <PublicationProvider
                editor={editor}
                resolveFileUrl={resolveFileUrl}
            >
                <OutlineLayout outline={<PublicationOutline editor={editor} />}>
                    {header}
                    <div className="mx-auto w-full max-w-[1500px]">
                        {notices}
                        <PublicationView
                            editor={editor}
                            theme={theme}
                            editable={editable}
                        />
                    </div>
                </OutlineLayout>
            </PublicationProvider>
        );
    }

    return (
        <OutlineLayout outline={<BlockOutline editor={editor} />}>
            {header}
            <div className="mx-auto w-full max-w-[1500px]">
                {notices}
                <BlockNoteView
                    editor={editor}
                    theme={theme}
                    editable={editable}
                    formattingToolbar={false}
                    slashMenu={false}
                    filePanel={false}
                    linkToolbar={false}
                >
                    <FormattingToolbarController
                        formattingToolbar={EditorFormattingToolbar}
                    />

                    <EditorSlashMenu />
                    <LinkToolbarController linkToolbar={ItemLinkToolbar} />

                    <FilePanelController
                        filePanel={EditorFilePanel}
                    />
                </BlockNoteView>
            </div>
        </OutlineLayout>
    );
}
