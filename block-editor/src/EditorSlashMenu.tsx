import { getEntry } from './fileApi';
import { useItemContext } from './ItemContext';
import { filterSuggestionItems, insertOrUpdateBlockForSlashMenu } from '@blocknote/core/extensions';
import {
  getDefaultReactSlashMenuItems,
  SuggestionMenuController,
  useBlockNoteEditor,
} from '@blocknote/react';
import { RiFunctionLine, RiInformationLine } from 'react-icons/ri';
import type { schema } from './schema';
import { TextSelection } from 'prosemirror-state';
import { useState } from 'react';
import {
    absolutePositionToRelativePosition,
    relativePositionToAbsolutePosition,
    ySyncPluginKey,
    yUndoPluginKey,
} from 'y-prosemirror';
import type { RelativePosition } from 'yjs';
import { CitationPicker } from './components/CitationPicker';
import { citationId } from './citationMetadata';

export function EditorSlashMenu() {
  const editor = useBlockNoteEditor<
    typeof schema.blockSchema,
    typeof schema.inlineContentSchema,
    typeof schema.styleSchema
  >();
  const [position, setPosition] = useState<RelativePosition | null>(null);
  const [pickerError, setPickerError] = useState('');

  function startCitation() {
    const view = editor.prosemirrorView;
    if (!view) return;
    const sync = ySyncPluginKey.getState(view.state);
    if (!sync?.binding) return;
    setPickerError('');
    setPosition(absolutePositionToRelativePosition(
        view.state.selection.from, sync.type, sync.binding.mapping,
    ));
  }

  function closePicker() {
    setPosition(null);
    requestAnimationFrame(() => editor.prosemirrorView?.focus());
  }

  const { accessToken } = useItemContext();

  async function insertCitation(selectedId: string, signal: AbortSignal): Promise<boolean> {
    try {
      const entry = await getEntry(selectedId, accessToken, signal, 'no-store');
      if (signal.aborted) return false;
      if (entry.id !== selectedId || entry.type !== 'cite') {
        setPickerError('Only sources can be cited.');
        return false;
      }
    } catch {
      if (!signal.aborted) setPickerError('The selected source is not available.');
      return false;
    }
    const view = editor.prosemirrorView;
    const fileId = citationId(selectedId);
    if (!view || !position || !fileId || !editor.isEditable) return false;
    const sync = ySyncPluginKey.getState(view.state);
    const offset = sync?.binding && relativePositionToAbsolutePosition(
        sync.doc, sync.type, position, sync.binding.mapping,
    );
    const nodeType = view.state.schema.nodes.citation;
    if (typeof offset !== 'number') {
        setPickerError('The insertion position is no longer available.');
        return false;
    }
    const target = view.state.doc.resolve(offset);
    const index = target.index();
    if (!target.parent.inlineContent || !target.parent.canReplaceWith(index, index, nodeType)) {
        setPickerError('This position cannot contain a citation.');
        return false;
    }
    const undoManager = yUndoPluginKey.getState(view.state)?.undoManager;
    undoManager?.stopCapturing();
    view.dispatch(view.state.tr
        .setSelection(TextSelection.create(view.state.doc, offset))
        .replaceSelectionWith(nodeType.create({ fileId }), false)
        .scrollIntoView());
    undoManager?.stopCapturing();
    closePicker();
    return true;
  }

  return (
    <>
    <SuggestionMenuController
      triggerCharacter="/"
      getItems={async (query) =>
        filterSuggestionItems(
          [
            ...getDefaultReactSlashMenuItems(editor),
            {
              title: 'Citation',
              subtext: 'Select a source from the workspace',
              aliases: ['cite', 'source'],
              group: 'Insert',
              icon: <RiInformationLine />,
              onItemClick: startCitation,
            },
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
    {position && <CitationPicker select={insertCitation} cancel={closePicker} error={pickerError} />}
    </>
  );
}
