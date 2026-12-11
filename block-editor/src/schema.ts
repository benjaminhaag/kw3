import {
    BlockNoteSchema,
    createHeadingBlockSpec,
    defaultBlockSpecs,
    defaultInlineContentSpecs,
    defaultStyleSpecs,
} from '@blocknote/core';
import { bundledLanguagesInfo } from 'shiki';
import { createCustomCodeBlockSpec } from './blocks/CodeBlock';
import { createCustomImageBlockSpec } from './blocks/ImageBlock';
import { inlineMath } from './inlineContent/InlineMath';
import { citation } from './inlineContent/Citation';
import { mathBlock } from './blocks/MathBlock';
import { calloutBlock } from './blocks/CalloutBlock';

const supportedLanguages = Object.fromEntries(
    bundledLanguagesInfo.map(language => [
        language.id,
        {
            name: language.name,
            aliases: language.aliases ?? [],
        },
    ]),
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
    codeBlock: createCustomCodeBlockSpec({
        defaultLanguage: 'text',
        indentLineWithTab: true,
        supportedLanguages: {
            text: { name: 'Plain Text' },
            ...supportedLanguages,
        },
    }),
    image: createCustomImageBlockSpec(),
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
