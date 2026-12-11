import { createExtension } from '@blocknote/core';
import { Plugin } from 'prosemirror-state';
import type { Node } from 'prosemirror-model';
import { ySyncPluginKey } from 'y-prosemirror';

const listTypes = new Set([
  'bulletListItem',
  'numberedListItem',
  'checkListItem',
]);

function isListBlock(node: Node): boolean {
  return (
    node.type.name === 'blockContainer' &&
    listTypes.has(node.firstChild?.type.name ?? '')
  );
}

function hasValidNesting(doc: Node): boolean {
  let valid = true;

  doc.descendants((node) => {
    if (!valid) {
      return false;
    }

    if (node.type.name !== 'blockContainer') {
      return true;
    }

    const children = node.lastChild;

    if (children?.type.name !== 'blockGroup') {
      return true;
    }

    if (!isListBlock(node)) {
      valid = false;
      return false;
    }

    children.forEach((child) => {
      if (!isListBlock(child)) {
        valid = false;
      }
    });

    return valid;
  });

  return valid;
}

export const restrictNesting = createExtension({
  key: 'restrictNesting',
  keyboardShortcuts: {
    Enter: ({ editor }) => {
        const { block } = editor.getTextCursorPosition();

        if (!listTypes.has(block.type)) {
            return false;
        }

        if (!Array.isArray(block.content) || block.content.length !== 0) {
            return false;
        }

        if (!editor.canUnnestBlock()) {
            return false;
        }

        editor.unnestBlock();

        return true;
    },
  },
  prosemirrorPlugins: [
    new Plugin({
        filterTransaction(transaction) {
            if (
                !transaction.docChanged ||
                transaction.getMeta(ySyncPluginKey)?.isChangeOrigin === true
            ) {
                return true;
            }

            return hasValidNesting(transaction.doc) ||
                !hasValidNesting(transaction.before);
        },
    }),
  ],
});
