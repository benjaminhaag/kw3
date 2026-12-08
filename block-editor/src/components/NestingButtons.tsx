import { formatKeyboardShortcut } from '@blocknote/core';
import {
  useBlockNoteEditor,
  useComponentsContext,
  useDictionary,
  useEditorState,
} from '@blocknote/react';
import { RiIndentDecrease, RiIndentIncrease } from 'react-icons/ri';

const listTypes = new Set([
  'bulletListItem',
  'numberedListItem',
  'checkListItem',
]);

export function NestingButton({
  direction,
}: {
  direction: 'nest' | 'unnest';
}) {
  const editor = useBlockNoteEditor();
  const Components = useComponentsContext()!;
  const dict = useDictionary();

  const state = useEditorState({
    editor,
    selector: ({ editor }) => {
      const cursor = editor.getTextCursorPosition();
      const blocks = editor.getSelection()?.blocks ?? [
        cursor.block,
      ];

      return {
        visible:
          editor.isEditable &&
          blocks.every((block) => listTypes.has(block.type)),

        canNest:
          editor.canNestBlock() &&
          cursor.prevBlock !== undefined &&
          listTypes.has(cursor.prevBlock.type),

        canUnnest: editor.canUnnestBlock(),
      };
    },
  });

  if (!state.visible) {
    return null;
  }

  const isNest = direction === 'nest';
  const enabled = isNest ? state.canNest : state.canUnnest;
  const labels = dict.formatting_toolbar[direction];

  return (
    <Components.FormattingToolbar.Button
      className="bn-button"
      data-test={isNest ? 'nestBlock' : 'unnestBlock'}
      isDisabled={!enabled}
      label={labels.tooltip}
      mainTooltip={labels.tooltip}
      secondaryTooltip={formatKeyboardShortcut(
        labels.secondary_tooltip,
        dict.generic.ctrl_shortcut,
      )}
      icon={
        isNest ? <RiIndentIncrease /> : <RiIndentDecrease />
      }
      onClick={() => {
        if (!enabled) {
          return;
        }

        editor.focus();

        if (isNest) {
          editor.nestBlock();
        } else {
          editor.unnestBlock();
        }
      }}
    />
  );
}