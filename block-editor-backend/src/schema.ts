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
        type: 'citation',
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
        type: 'inlineMath',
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
