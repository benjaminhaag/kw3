import { createExtension } from '@blocknote/core';
import { Plugin, PluginKey } from 'prosemirror-state';
import type { EditorState } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { Decoration, DecorationSet } from 'prosemirror-view';
import type { Node } from 'prosemirror-model';
import { ySyncPluginKey } from 'y-prosemirror';
import {
    computeDepths,
    countPublicationProblems,
    isInputLineText,
    isInvalidContainer,
} from './structure.ts';

export const depthPluginKey = new PluginKey<Map<string, number>>('publicationDepths');

// Local edits (typing, paste, drag and drop, block API calls) cannot add
// structure the publication does not allow. Synchronized transactions,
// including undo and redo, are never rejected: refusing them would let the
// editor diverge from the shared Yjs document. Invalid remote or legacy
// structures are kept and marked, and local edits may still repair them.
export function acceptsPublicationTransaction(
    before: Node,
    after: Node,
    menuOpen = false,
): boolean {
    const problems = countPublicationProblems(after, menuOpen);

    return problems === 0 || problems <= countPublicationProblems(before, menuOpen);
}

// BlockNote's slash menu state (its plugin key is not exported).
function isSuggestionMenuOpen(state: EditorState): boolean {
    const plugin = state.plugins.find(plugin =>
        (plugin as unknown as { key: string }).key.startsWith('SuggestionMenuPlugin'));

    return plugin?.getState(state) !== undefined;
}

function cursorBlockId(state: EditorState): string | undefined {
    const { $from } = state.selection;

    for (let depth = $from.depth; depth > 0; depth--) {
        const node = $from.node(depth);

        if (node.type.name === 'blockContainer') {
            return node.attrs.id;
        }
    }

    return undefined;
}

// A slash menu closed without choosing an item leaves its query in the input
// line. Without a "/" that text is not an input line any more, so clear it,
// as the query was only ever input for the menu.
function clearAbandonedQuery(view: EditorView, blockId: string): void {
    view.state.doc.descendants((node, position) => {
        if (node.type.name !== 'blockContainer' || node.attrs.id !== blockId) {
            return true;
        }

        const content = node.firstChild!;

        if (
            content.type.name === 'paragraph' &&
            node.childCount === 1 &&
            !isInputLineText(content.textContent)
        ) {
            view.dispatch(view.state.tr.delete(position + 2, position + 2 + content.content.size));
        }

        return false;
    });
}

function invalidDecorations(doc: Node): DecorationSet {
    const decorations: Decoration[] = [];

    doc.descendants((node, position) => {
        if (node.type.name === 'blockContainer' && isInvalidContainer(node)) {
            decorations.push(Decoration.node(position, position + node.nodeSize, {
                'data-kw-invalid': 'true',
            }));
        }

        return true;
    });

    return DecorationSet.create(doc, decorations);
}

export const publicationStructure = createExtension({
    key: 'publicationStructure',
    prosemirrorPlugins: [
        new Plugin({
            filterTransaction(transaction, state) {
                if (
                    !transaction.docChanged ||
                    transaction.getMeta(ySyncPluginKey)?.isChangeOrigin === true
                ) {
                    return true;
                }

                return acceptsPublicationTransaction(
                    transaction.before,
                    transaction.doc,
                    isSuggestionMenuOpen(state),
                );
            },
            view: () => {
                let menuLine: string | undefined;

                return {
                    update(view) {
                        if (isSuggestionMenuOpen(view.state)) {
                            menuLine = cursorBlockId(view.state);
                        } else if (menuLine !== undefined) {
                            const line = menuLine;
                            menuLine = undefined;
                            queueMicrotask(() => {
                                if (!view.isDestroyed) {
                                    clearAbandonedQuery(view, line);
                                }
                            });
                        }
                    },
                };
            },
        }),
        new Plugin({
            key: depthPluginKey,
            state: {
                init: (_config, state) => computeDepths(state.doc),
                apply: (transaction, depths) => transaction.docChanged
                    ? computeDepths(transaction.doc)
                    : depths,
            },
        }),
        new Plugin<DecorationSet>({
            state: {
                init: (_config, state) => invalidDecorations(state.doc),
                apply: (transaction, decorations) => transaction.docChanged
                    ? invalidDecorations(transaction.doc)
                    : decorations,
            },
            props: {
                decorations(state) {
                    return this.getState(state);
                },
            },
        }),
    ],
});
