import {
    BlockNoteSchema,
    defaultInlineContentSpecs,
} from '@blocknote/core';
import type { Block } from '@blocknote/core';
import { en } from '@blocknote/core/locales';
import { createReactBlockSpec } from '@blocknote/react';
import { schema as blockSchema } from '../schema';
import { ImportFrame, ImportTitle, SectionFrame, SectionTitle } from './blockViews';
import { BLOCK_IMPORT, PUBLICATION_HEADING, inlineText } from './structure';
import { toggledState } from './toggledState';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyBlock = any;

function exportTitle(block: Block<AnyBlock, AnyBlock, AnyBlock>): string {
    return inlineText(block.content);
}

// A section: a collapsible heading whose level follows its depth. Its title
// is inline text; Enter in an open section starts its children.
const publicationHeading = createReactBlockSpec(
    {
        type: PUBLICATION_HEADING,
        propSchema: {},
        content: 'inline',
    },
    {
        meta: {
            dropsIntoChildren: () => true,
        },
        // An empty child stays inside on Enter: an import's empty title is its
        // normal state, not an empty line to leave the section with.
        // Shift-Tab and Backspace still outdent.
        experimental_keyboard: (block: { id: string }) => ({
            enter: toggledState.get(block) ? 'into-children' : 'split',
            shiftEnter: 'same-as-enter',
            emptyChildEnter: 'stay',
        }),
        render: props => <SectionTitle block={props.block} editor={props.editor} contentRef={props.contentRef} />,
        renderFrame: props => <SectionFrame block={props.block} editor={props.editor} slotRef={props.slotRef} />,
        toExternalHTML: props => <h2>{exportTitle(props.block as AnyBlock)}</h2>,
    },
)();

// A block import: a leaf that shows one block document read-only.
// Its inline text is the optional title override.
const blockImport = createReactBlockSpec(
    {
        type: BLOCK_IMPORT,
        propSchema: {
            fileId: { default: '' },
            showHeading: { default: true },
        },
        content: 'inline',
    },
    {
        experimental_keyboard: { shiftEnter: 'same-as-enter' },
        render: props => <ImportTitle block={props.block} editor={props.editor} contentRef={props.contentRef} />,
        renderFrame: props => <ImportFrame block={props.block} editor={props.editor} slotRef={props.slotRef} />,
        toExternalHTML: props => <p>{exportTitle(props.block as AnyBlock) || '[Imported block]'}</p>,
    },
)();

// Publication mode only has sections and imports. Paragraphs are BlockNote's
// input lines (new lines and slash menu queries); they are never stored.
// Titles are plain text: no styles, links or other inline content.
export const publicationSchema = BlockNoteSchema.create({
    blockSpecs: {
        paragraph: blockSchema.blockSpecs.paragraph,
        publicationHeading,
        blockImport,
    },
    styleSpecs: {},
    // Typed as the defaults; at runtime only text exists.
    inlineContentSpecs: { text: defaultInlineContentSpecs.text } as unknown as typeof defaultInlineContentSpecs,
});

// BlockNote's English dictionary with publication placeholders.
const INPUT_PLACEHOLDER = "Type '/' to add a section or import a block";

export const publicationDictionary = {
    ...en,
    placeholders: {
        ...en.placeholders,
        default: INPUT_PLACEHOLDER,
        emptyDocument: INPUT_PLACEHOLDER,
    },
};
