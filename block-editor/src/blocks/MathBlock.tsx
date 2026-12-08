import { plainContentToString } from '@blocknote/core';
import {
  createReactBlockSpec,
  useEditorState,
} from '@blocknote/react';
import katex from 'katex';

export const mathBlock = createReactBlockSpec(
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
    render: function MathBlockView({ block, editor, contentRef }) {
      const isSelected = useEditorState({
        editor,
        selector: ({ editor }) =>
          editor.isEditable &&
          editor.getTextCursorPosition().block.id === block.id,
      });

      const source = plainContentToString(block.content);

      const html = katex.renderToString(source, {
        displayMode: true,
        throwOnError: false,
        trust: false,
      });

      return (
        <div
          className="kw-math-block"
          data-editing={isSelected}
        >
          <div
            className="kw-math-block-preview"
            contentEditable={false}
            onClick={() => {
              if (!editor.isEditable) {
                return;
              }

              editor.setTextCursorPosition(block.id, 'end');
              editor.focus();
            }}
          >
            {source.length === 0 ? (
              <span className="kw-inline-math-placeholder">
                ∑ LaTeX
              </span>
            ) : (
              <div dangerouslySetInnerHTML={{ __html: html }} />
            )}
          </div>

          <pre className="kw-math-block-source">
            <code ref={contentRef} />
          </pre>
        </div>
      );
    },
  },
)();
