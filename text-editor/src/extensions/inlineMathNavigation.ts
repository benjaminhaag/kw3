import { createExtension } from '@blocknote/core';
import { TextSelection } from 'prosemirror-state';

export const inlineMathNavigation = createExtension({
  key: 'inlineMathNavigation',
  keyboardShortcuts: {
    ArrowLeft: ({ editor }) => {
      const view = editor.prosemirrorView!;
      const { selection } = view.state;
      const { $from } = selection;

      if (!selection.empty) {
        return false;
      }

      let target: number;

      if ($from.parent.type.name === 'inlineMath') {
        if ($from.parentOffset !== 0) {
          return false;
        }

        target = $from.before();
      } else if ($from.nodeBefore?.type.name === 'inlineMath') {
        target = $from.pos - 1;
      } else {
        return false;
      }

      view.dispatch(
        view.state.tr.setSelection(
          TextSelection.create(view.state.doc, target),
        ),
      );

      return true;
    },

    ArrowRight: ({ editor }) => {
      const view = editor.prosemirrorView!;
      const { selection } = view.state;
      const { $from } = selection;

      if (!selection.empty) {
        return false;
      }

      let target: number;

      if ($from.parent.type.name === 'inlineMath') {
        if ($from.parentOffset !== $from.parent.content.size) {
          return false;
        }

        target = $from.after();
      } else if ($from.nodeAfter?.type.name === 'inlineMath') {
        target = $from.pos + 1;
      } else {
        return false;
      }

      view.dispatch(
        view.state.tr.setSelection(
          TextSelection.create(view.state.doc, target),
        ),
      );

      return true;
    },
  },
});