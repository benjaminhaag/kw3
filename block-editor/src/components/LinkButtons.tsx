import {
    formatKeyboardShortcut,
    isTableCellSelection,
} from '@blocknote/core';
import {
    FormattingToolbarExtension,
    ShowSelectionExtension,
} from '@blocknote/core/extensions';
import {
    useBlockNoteEditor,
    useComponentsContext,
    useDictionary,
    useEditorDOMElement,
    useEditorState,
    useExtension,
    usePortalElement,
    type LinkToolbarProps,
} from '@blocknote/react';
import { useCallback, useEffect, useState } from 'react';
import { RiLink } from 'react-icons/ri';
import { LinkDialog } from './LinkDialog';

type LinkSelection = {
    url: string;
    text: string;
    range: { from: number; to: number };
};

// BlockNote's CreateLinkButton (same visibility rules and Ctrl/Cmd+K
// shortcut), opening the tabbed link dialog instead of the URL form.
export function CreateLinkButton() {
    const editor = useBlockNoteEditor<any, any, any>();
    const editorDOMElement = useEditorDOMElement();
    const Components = useComponentsContext()!;
    const dict = useDictionary();
    const portalElement = usePortalElement();

    const formattingToolbar = useExtension(FormattingToolbarExtension);
    const { showSelection } = useExtension(ShowSelectionExtension);

    const state = useEditorState({
        editor,
        selector: ({ editor }): LinkSelection | undefined => {
            const selection = editor.prosemirrorState.selection;

            if (
                !editor.isEditable ||
                selection.empty ||
                !('link' in editor.schema.inlineContentSchema) ||
                isTableCellSelection(selection) ||
                !(editor.getSelection()?.blocks ?? [
                    editor.getTextCursorPosition().block,
                ]).some(block => block.content !== undefined)
            ) {
                return undefined;
            }

            return {
                url: editor.getSelectedLinkUrl() ?? '',
                text: editor.getSelectedText(),
                range: { from: selection.from, to: selection.to },
            };
        },
    });

    // The dialog belongs to the selection it was opened for and closes as
    // soon as that changes, e.g. after the link was written.
    const [openFor, setOpenFor] = useState<LinkSelection | undefined>();
    const open = state !== undefined && openFor === state;

    useEffect(() => {
        showSelection(open, 'createLinkButton');
        return () => showSelection(false, 'createLinkButton');
    }, [open, showSelection]);

    const setOpen = useCallback((next: boolean) => {
        if (!next) {
            editor.focus();
        }

        setOpenFor(next ? state : undefined);
    }, [editor, state]);

    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            if (
                editor.isEditable &&
                (event.ctrlKey || event.metaKey) &&
                event.key === 'k'
            ) {
                setOpenFor(state);
                event.preventDefault();
            }
        };

        editorDOMElement?.addEventListener('keydown', handleKeyDown);

        return () => {
            editorDOMElement?.removeEventListener('keydown', handleKeyDown);
        };
    }, [editor, editorDOMElement, state]);

    if (state === undefined) {
        return null;
    }

    return (
        <Components.Generic.Popover.Root
            open={open}
            onOpenChange={setOpen}
            portalElement={portalElement}
        >
            <Components.Generic.Popover.Trigger>
                <Components.FormattingToolbar.Button
                    className="bn-button"
                    data-test="createLink"
                    label={dict.formatting_toolbar.link.tooltip}
                    mainTooltip={dict.formatting_toolbar.link.tooltip}
                    secondaryTooltip={formatKeyboardShortcut(
                        dict.formatting_toolbar.link.secondary_tooltip,
                        dict.generic.ctrl_shortcut,
                    )}
                    icon={<RiLink />}
                    onClick={() => setOpen(!open)}
                />
            </Components.Generic.Popover.Trigger>
            <Components.Generic.Popover.Content
                className="bn-popover-content bn-panel-popover"
                variant="panel-popover"
            >
                <LinkDialog
                    url={state.url}
                    text={state.text}
                    range={state.range}
                    showTextField={false}
                    setToolbarOpen={next => formattingToolbar.store.setState(next)}
                />
            </Components.Generic.Popover.Content>
        </Components.Generic.Popover.Root>
    );
}

// BlockNote's EditLinkButton, opening the tabbed link dialog. Internal
// references open on the Reference tab.
export function EditLinkButton(
    props: Pick<
        LinkToolbarProps,
        'url' | 'text' | 'range' | 'setToolbarOpen' | 'setToolbarPositionFrozen'
    >,
) {
    const Components = useComponentsContext()!;
    const portalElement = usePortalElement();
    const dict = useDictionary();

    return (
        <Components.Generic.Popover.Root
            onOpenChange={props.setToolbarPositionFrozen}
            portalElement={portalElement}
        >
            <Components.Generic.Popover.Trigger>
                <Components.LinkToolbar.Button
                    className="bn-button"
                    mainTooltip={dict.link_toolbar.edit.tooltip}
                    isSelected={false}
                >
                    {dict.link_toolbar.edit.text}
                </Components.LinkToolbar.Button>
            </Components.Generic.Popover.Trigger>
            <Components.Generic.Popover.Content
                className="bn-popover-content bn-panel-popover"
                variant="panel-popover"
            >
                <LinkDialog {...props} />
            </Components.Generic.Popover.Content>
        </Components.Generic.Popover.Root>
    );
}
