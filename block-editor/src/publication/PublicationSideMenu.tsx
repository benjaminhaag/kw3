import { SideMenuExtension, SuggestionMenu } from '@blocknote/core/extensions';
import {
    AddBlockButton,
    DragHandleButton,
    DragHandleMenu,
    RemoveBlockItem,
    SideMenu,
    useBlockNoteEditor,
    useComponentsContext,
    useDictionary,
    useEditorState,
    useExtension,
    useExtensionState,
} from '@blocknote/react';
import { AiOutlinePlus } from 'react-icons/ai';
import { usePublication } from './PublicationContext';
import type { publicationSchema } from './schema';
import { BLOCK_IMPORT } from './structure';

function useHoveredBlock() {
    const editor = useBlockNoteEditor<typeof publicationSchema.blockSchema>();
    const id = useExtensionState(SideMenuExtension, { selector: state => state?.block.id });
    // The pointer can stay on the same block through local or remote edits.
    return useEditorState({ editor, selector: () => id ? editor.getBlock(id) : undefined });
}

function PublicationDragMenu() {
    const editor = useBlockNoteEditor<typeof publicationSchema.blockSchema>();
    const block = useHoveredBlock();
    const Menu = useComponentsContext()!.Generic.Menu;
    const dictionary = useDictionary();
    const { openItem } = usePublication();

    if (block?.type !== BLOCK_IMPORT) return <DragHandleMenu />;

    const { fileId, showHeading } = block.props;
    return (
        <DragHandleMenu>
            <RemoveBlockItem>{dictionary.drag_handle.delete_menuitem}</RemoveBlockItem>
            <Menu.Item className="bn-menu-item" onClick={() => {
                editor.updateBlock(block.id, { props: { showHeading: showHeading === false } });
            }}>
                {showHeading === false ? 'Show heading' : 'Hide heading'}
            </Menu.Item>
            <Menu.Item className="bn-menu-item" onClick={() => openItem(fileId, false)}>
                Open source
            </Menu.Item>
        </DragHandleMenu>
    );
}

export function PublicationSideMenu() {
    const block = useHoveredBlock();
    const editor = useBlockNoteEditor<typeof publicationSchema.blockSchema>();
    const suggestionMenu = useExtension(SuggestionMenu);
    const Button = useComponentsContext()!.SideMenu.Button;
    const dictionary = useDictionary();
    const headingless = block?.type === BLOCK_IMPORT && 'showHeading' in block.props &&
        block.props.showHeading === false;

    return (
        <SideMenu>
            {headingless ? (
                <Button
                    className="bn-button"
                    label={dictionary.side_menu.add_block_label}
                    icon={<AiOutlinePlus data-test="dragHandleAdd" />}
                    onClick={() => {
                        const [line] = editor.insertBlocks([{ type: 'paragraph' }], block, 'after');
                        editor.setTextCursorPosition(line);
                        suggestionMenu.openSuggestionMenu('/');
                    }}
                />
            ) : <AddBlockButton />}
            <DragHandleButton dragHandleMenu={PublicationDragMenu} />
        </SideMenu>
    );
}
