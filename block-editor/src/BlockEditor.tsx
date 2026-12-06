import '@blocknote/core/fonts/inter.css';
import '@blocknote/shadcn/style.css';
import 'katex/dist/katex.min.css';

import { useLayoutEffect } from 'react';

import {
    FilePanelController,
    FormattingToolbarController,
    useCreateBlockNote,
} from '@blocknote/react';
import { BlockNoteView } from '@blocknote/shadcn';

import { schema } from './schema';
import { restrictNesting } from './extensions/restrictNesting';
import { syntaxHighlighting } from './extensions/syntaxHighlighting';
import { inlineMathNavigation } from './extensions/inlineMathNavigation';

import { EditorFormattingToolbar } from './EditorFormattingToolbar';
import { EditorSlashMenu } from './EditorSlashMenu';
import { EditorFilePanel } from './components/EditorFilePanel';

import type { EditorTheme } from './protocol';
import type { FileContent } from './fileApi';

import { useAutosave } from './useAutosave';
import { useItemResolver } from './useItemResolver';
import { SaveStatus } from './saveStatus';

interface BlockEditorProps {
    id: string;
    accessToken: string;
    theme: EditorTheme;
    file: FileContent;
}

export default function BlockEditor({
    id,
    accessToken,
    theme,
    file,
}: BlockEditorProps) {
    const {
        scheduleSave,
        retrySave,
        status,
        lastSavedAt,
        hasUnsavedChanges,
    } = useAutosave(id, accessToken, file);

    const resolveFileUrl = useItemResolver(
        accessToken,
        theme,
    );

    const initialContent = file.content.trim() === ''
        ? undefined
        : JSON.parse(file.content);

    const editor = useCreateBlockNote({
        schema,
        resolveFileUrl,
        initialContent,
        extensions: [
            restrictNesting,
            syntaxHighlighting,
            inlineMathNavigation,
        ],
    });

    useLayoutEffect(() => {
        document.documentElement.classList.toggle(
            'dark',
            theme === 'dark',
        );

        document.documentElement.style.colorScheme = theme;
    }, [theme]);

    return (
        <div className="mx-auto w-full max-w-[1500px]">
            <SaveStatus
                status={status}
                lastSavedAt={lastSavedAt}
                hasUnsavedChanges={hasUnsavedChanges}
                onRetry={retrySave}
            />

            <BlockNoteView
                editor={editor}
                theme={theme}
                formattingToolbar={false}
                slashMenu={false}
                filePanel={false}
                onChange={() => {
                    scheduleSave(
                        JSON.stringify(editor.document),
                    );
                }}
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