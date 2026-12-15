import { filterSuggestionItems, insertOrUpdateBlockForSlashMenu } from '@blocknote/core';
import { BlockNoteView } from '@blocknote/shadcn';
import { SideMenuController, SuggestionMenuController, useEditorState } from '@blocknote/react';
import type { DefaultReactSuggestionItem } from '@blocknote/react';
import { RiFileTextLine, RiHeading } from 'react-icons/ri';
import type { EditorTheme } from '../protocol';
import { usePublication } from './PublicationContext';
import { PublicationSideMenu } from './PublicationSideMenu';
import { BLOCK_IMPORT, PUBLICATION_HEADING, countPublicationProblems, isInputLine } from './structure';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyEditor = any;

// Like BlockNote's slash menu items, but only an input line is replaced: an
// empty title is not an empty block, so other blocks get the new one after.
function insertFromSlashMenu(editor: AnyEditor, block: { type: string }): void {
    const current = editor.getTextCursorPosition().block;

    if (isInputLine(current)) {
        insertOrUpdateBlockForSlashMenu(editor, block);
        return;
    }

    const [inserted] = editor.insertBlocks([block], current, 'after');
    editor.setTextCursorPosition(inserted, 'end');
}

// The slash menu of publication mode: sections and block imports only.
function slashMenuItems(
    editor: AnyEditor,
    requestImport: (blockId: string) => void,
): DefaultReactSuggestionItem[] {
    return [
        {
            title: 'Section',
            subtext: 'A collapsible heading that groups imports and subsections',
            aliases: ['heading', 'chapter', 'h'],
            group: 'Publication',
            icon: <RiHeading size={18} />,
            onItemClick: () => insertFromSlashMenu(editor, { type: PUBLICATION_HEADING }),
        },
        {
            title: 'Block import',
            subtext: 'Show a block document, kept up to date',
            aliases: ['import', 'block', 'document', BLOCK_IMPORT],
            group: 'Publication',
            icon: <RiFileTextLine size={18} />,
            onItemClick: () => requestImport(editor.getTextCursorPosition().block.id),
        },
    ];
}

// The regular BlockNote UI with publication blocks: side menu, drag handles,
// drag and drop and nesting are BlockNote's own. Formatting and link toolbars
// are off because titles are plain text.
export function PublicationView({
    editor,
    theme,
    editable,
}: {
    editor: AnyEditor;
    theme: EditorTheme;
    editable: boolean;
}) {
    const { requestImport } = usePublication();
    const problems = useEditorState({
        editor,
        selector: ({ editor }) => countPublicationProblems(editor.prosemirrorState.doc),
    });

    return (
        <>
            {problems > 0 && (
                <div role="alert" className="kw-publication-problem">
                    This publication contains {problems} element(s) that
                    publications do not support (marked in red). They are kept
                    unchanged; delete or move them to restore a valid structure.
                </div>
            )}

            <BlockNoteView
                className="kw-publication"
                editor={editor}
                theme={theme}
                editable={editable}
                sideMenu={false}
                slashMenu={false}
                formattingToolbar={false}
                linkToolbar={false}
                filePanel={false}
                tableHandles={false}
                emojiPicker={false}
            >
                <SideMenuController sideMenu={PublicationSideMenu} />
                <SuggestionMenuController
                    triggerCharacter="/"
                    getItems={async query => filterSuggestionItems(
                        slashMenuItems(editor, requestImport),
                        query,
                    )}
                />
            </BlockNoteView>
        </>
    );
}
