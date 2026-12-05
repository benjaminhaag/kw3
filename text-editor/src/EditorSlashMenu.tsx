import { filterSuggestionItems, insertOrUpdateBlockForSlashMenu } from '@blocknote/core/extensions';
import {
  getDefaultReactSlashMenuItems,
  SuggestionMenuController,
  useBlockNoteEditor,
} from '@blocknote/react';
import { RiAlarmWarningLine, RiAlertLine, RiErrorWarningLine, RiFunctionLine, RiInformationLine, RiLightbulbLine } from 'react-icons/ri';
import type { schema } from './schema';
import { TextSelection } from 'prosemirror-state';

export function EditorSlashMenu() {
  const editor = useBlockNoteEditor<
    typeof schema.blockSchema,
    typeof schema.inlineContentSchema,
    typeof schema.styleSchema
  >();

  return (
    <SuggestionMenuController
      triggerCharacter="/"
      getItems={async (query) =>
        filterSuggestionItems(
          [
            ...getDefaultReactSlashMenuItems(editor),
            {
              title: 'Inline Formula',
              subtext: 'Insert an inline LaTeX formula',
              aliases: ['math', 'latex', 'equation', 'formula'],
              group: 'Math',
              icon: <RiFunctionLine />,
              onItemClick: () => {
                editor.insertInlineContent([
                    {
                    type: 'inlineMath',
                    content: '',
                    },
                ]);

                const view = editor.prosemirrorView!;
                const { selection } = view.state;

                if (selection.$from.nodeBefore?.type.name === 'inlineMath') {
                    view.dispatch(
                    view.state.tr.setSelection(
                        TextSelection.create(
                        view.state.doc,
                        selection.from - 1,
                        ),
                    ),
                    );
                }

                editor.focus();
                },
            },
            {
                title: 'Block Formula',
                subtext: 'Insert a LaTeX formula block',
                aliases: ['math', 'latex', 'equation', 'formula'],
                group: 'Math',
                icon: <RiFunctionLine />,
                onItemClick: () => {
                    const block = insertOrUpdateBlockForSlashMenu(editor, {
                        type: 'mathBlock',
                        content: '',
                    });

                    editor.setTextCursorPosition(block.id, 'start');
                    editor.focus();
                },
            },
            {
                title: 'Callout',
                subtext: 'Insert a callout block',
                aliases: [
                    'alert',
                    'note',
                    'tip',
                    'important',
                    'warning',
                    'caution',
                ],
                group: 'Callouts',
                icon: <RiInformationLine />,
                onItemClick: () => {
                    const block = insertOrUpdateBlockForSlashMenu(editor, {
                        type: 'callout',
                        props: {
                            variant: 'note',
                        },
                    });

                    editor.setTextCursorPosition(block.id, 'start');
                    editor.focus();
                },
            },
          ],
          query,
        )
      }
    />
  );
}