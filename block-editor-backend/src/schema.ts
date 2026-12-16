import {
    BlockNoteSchema,
    createBlockSpec,
    createCodeBlockSpec,
    createHeadingBlockSpec,
    createInlineContentSpec,
    defaultBlockSpecs,
    defaultInlineContentSpecs,
    defaultStyleSpecs,
} from '@blocknote/core';

const calloutBlock = createBlockSpec(
    {
        type: 'callout',
        propSchema: {
            variant: {
                default: 'note',
                values: [
                    'note',
                    'tip',
                    'important',
                    'warning',
                    'caution',
                ] as const,
            },
        },
        content: 'inline',
    },
    {
        render: () => {
            const dom = document.createElement('div');
            const contentDOM = document.createElement('div');

            dom.appendChild(contentDOM);

            return {
                dom,
                contentDOM,
            };
        },
    },
)();

const mathBlock = createBlockSpec(
    {
        type: 'mathBlock',
        propSchema: {},
        content: 'plain',
    },
    {
        meta: {
            code: true,
        },
        experimental_keyboard: {
            enter: 'split',
            shiftEnter: 'line-break',
            splitKeepsType: false,
        },
        render: () => {
            const dom = document.createElement('pre');
            const contentDOM = document.createElement('code');

            dom.appendChild(contentDOM);

            return {
                dom,
                contentDOM,
            };
        },
    },
)();

const citation = createInlineContentSpec(
    {
        type: 'citation' as const,
        propSchema: { fileId: { default: '' } },
        content: 'none',
    },
    {
        render: () => {
            const dom = document.createElement('span');
            dom.textContent = '[Citation]';
            return { dom };
        },
    },
);

const inlineMath = createInlineContentSpec(
    {
        type: 'inlineMath' as const,
        propSchema: {},
        content: 'plain',
    },
    {
        meta: {
            hasPreview: true,
            code: true,
        },
        render: () => {
            const dom = document.createElement('span');
            const contentDOM = document.createElement('code');

            dom.appendChild(contentDOM);

            return {
                dom,
                contentDOM,
            };
        },
    },
);

const {
    toggleListItem: _toggleListItem,
    ...blockSpecs
} = defaultBlockSpecs;

const {
    textColor: _textColor,
    backgroundColor: _backgroundColor,
    ...styleSpecs
} = defaultStyleSpecs;

function restrictBlockSpec<T extends {
    config: {
        propSchema: Record<string, unknown>;
    };
}>(spec: T): T {
    const propSchema = { ...spec.config.propSchema };

    delete propSchema.backgroundColor;
    delete propSchema.textColor;
    delete propSchema.textAlignment;

    return {
        ...spec,
        config: {
            ...spec.config,
            propSchema,
        },
    };
}

const restrictedBlockSpecs = {
    ...blockSpecs,
    heading: createHeadingBlockSpec({
        allowToggleHeadings: false,
    }),
    codeBlock: createCodeBlockSpec({
        defaultLanguage: 'text',
        indentLineWithTab: true,
        supportedLanguages: {
            text: {
                name: 'Plain Text',
            },
        },
    }),
    mathBlock,
    callout: calloutBlock,
};

for (const spec of Object.values(restrictedBlockSpecs)) {
    spec.config = restrictBlockSpec(spec).config;
}

export const schema = BlockNoteSchema.create({
    blockSpecs: restrictedBlockSpecs,
    styleSpecs,
    inlineContentSpecs: {
        ...defaultInlineContentSpecs,
        inlineMath,
        citation,
    },
});

// Publication mode. Sections and imports have plain-text titles as inline
// content; files store them as props.title (see publication.ts). The headless
// editor only needs specs that round-trip them. Keep the names, props and
// content in sync with block-editor/src/publication/schema.tsx.
function renderStructuralBlock() {
    const dom = document.createElement('div');

    return {
        dom,
        contentDOM: dom,
    };
}

const publicationHeading = createBlockSpec(
    {
        type: 'publicationHeading',
        propSchema: {},
        content: 'inline',
    },
    {
        render: renderStructuralBlock,
    },
)();

const blockImport = createBlockSpec(
    {
        type: 'blockImport',
        propSchema: {
            fileId: { default: '' },
            showHeading: { default: true },
        },
        content: 'inline',
    },
    {
        render: renderStructuralBlock,
    },
)();

export const publicationSchema = BlockNoteSchema.create({
    blockSpecs: {
        // Paragraphs are the editor's input lines; they are never stored.
        paragraph: restrictBlockSpec(defaultBlockSpecs.paragraph),
        publicationHeading,
        blockImport,
    },
    styleSpecs: {},
    // Typed as the defaults; at runtime only text exists.
    inlineContentSpecs: {
        text: defaultInlineContentSpecs.text,
    } as unknown as typeof defaultInlineContentSpecs,
});
