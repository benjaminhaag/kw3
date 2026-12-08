import { createCodeBlockSpec } from '@blocknote/core';
import type { CodeBlockOptions } from '@blocknote/core';
import { createReactBlockSpec } from '@blocknote/react';
import { LanguageSelect } from '../components/LanguageSelect';

export function createCustomCodeBlockSpec(
  options: Partial<CodeBlockOptions>,
) {
  const original = createCodeBlockSpec(options);

  const languages = Object.entries(
    options.supportedLanguages ?? {},
  )
    .map(([id, language]) => ({
      id,
      name: language.name,
      aliases: language.aliases,
    }))
    .sort((a, b) => {
      if (a.id === 'text') return -1;
      if (b.id === 'text') return 1;
      return a.name.localeCompare(b.name);
    });

  const custom = createReactBlockSpec(original.config, {
    render: ({ block, editor, contentRef }) => (
      <>
        <div
          contentEditable={false}
          className="absolute right-2 top-2 z-10"
        >
          {editor.isEditable && (
            <LanguageSelect
              languages={languages}
              value={block.props.language}
              onChange={(language) => {
                editor.updateBlock(block.id, {
                  props: { language },
                });
              }}
            />
          )}
        </div>

        <pre>
          <code ref={contentRef} />
        </pre>
      </>
    ),
  })();

  return {
    ...original,
    implementation: {
      ...original.implementation,
      render: custom.implementation.render,
    },
  };
}