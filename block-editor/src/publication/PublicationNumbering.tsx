import { useCallback, useMemo, useRef, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { useEditorState } from '@blocknote/react';
import type { Node } from 'prosemirror-model';
import type { PublicationSources } from './sources';
import { numberPublication, type PublicationNode } from './numbering';
import { NumberingContext, type PublicationNumbering } from './numberingContext';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyEditor = any;


/** The publication's structure (no titles), serialized so unrelated edits compare equal. */
function structureKey(doc: Node): string {
    function group(node: Node): PublicationNode[] {
        const nodes: PublicationNode[] = [];
        node.forEach(container => {
            const content = container.firstChild;
            const children = container.childCount > 1 && container.lastChild?.type.name === 'blockGroup'
                ? group(container.lastChild)
                : [];
            nodes.push({
                id: String(container.attrs.id),
                type: content?.type.name ?? '',
                ...(typeof content?.attrs.fileId === 'string' ? { fileId: content.attrs.fileId } : {}),
                ...(content?.attrs.showHeading === false ? { showHeading: false } : {}),
                children,
            });
        });
        return nodes;
    }
    return JSON.stringify(doc.firstChild ? group(doc.firstChild) : []);
}

function fileIds(nodes: readonly PublicationNode[], into = new Set<string>()): Set<string> {
    for (const node of nodes) {
        if (node.fileId) into.add(node.fileId);
        fileIds(node.children, into);
    }
    return into;
}

/**
 * Recomputes the numbering when the structure changes (local, remote, undo and
 * redo alike) or when an imported source's content changes. Title edits and
 * selection changes leave the structure key and therefore the numbers alone.
 * Nothing is written to the document.
 */
export function PublicationNumberingProvider({ editor, sources, children }: {
    editor: AnyEditor;
    sources: PublicationSources;
    children: ReactNode;
}) {
    const key = useEditorState({
        editor,
        selector: ({ editor }: { editor: AnyEditor }) => structureKey(editor.prosemirrorState.doc),
    }) as string;
    const tree = useMemo(() => JSON.parse(key) as PublicationNode[], [key]);
    const ids = useMemo(() => [...fileIds(tree)].sort(), [tree]);

    // Source states, through the existing subscriptions: no extra requests.
    const version = useRef(0);
    const subscribe = useCallback((listener: () => void) => {
        const stop = ids.map(id => sources.subscribe(id, () => {
            version.current++;
            listener();
        }));
        return () => stop.forEach(unsubscribe => unsubscribe());
    }, [sources, ids]);
    const sourceVersion = useSyncExternalStore(subscribe, () => version.current);

    const value = useMemo<PublicationNumbering>(() => {
        void sourceVersion;
        const headings = numberPublication(tree, fileId => {
            const state = sources.get(fileId);
            return state.status === 'ready' ? state.blocks : null;
        });
        return { headings, byKey: new Map(headings.map(heading => [heading.key, heading])) };
    }, [tree, sources, sourceVersion]);

    return <NumberingContext value={value}>{children}</NumberingContext>;
}
