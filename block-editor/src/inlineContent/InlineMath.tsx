import {
  createReactInlineContentSpec,
  useSourceInlineContentPreviewPopup,
} from '@blocknote/react';
import katex from 'katex';

export const inlineMath = createReactInlineContentSpec(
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
    render: function InlineMathView({ editor, node, getPos, contentRef }) {
      const { isSelected, open } =
        useSourceInlineContentPreviewPopup({
          editor,
          node,
          getPos,
        });

      const source = node.textContent;

      const html = katex.renderToString(source, {
        displayMode: false,
        throwOnError: false,
        trust: false,
      });

      return (
        <span
          className="kw-inline-math"
          data-editing={isSelected}
        >
          <span
            className="kw-inline-math-preview"
            contentEditable={false}
            onClick={() => open()}
          >
            {source.length === 0 ? (
              <span className="kw-inline-math-placeholder">
                ∑ LaTeX
              </span>
            ) : (
              <span
                dangerouslySetInnerHTML={{ __html: html }}
              />
            )}
          </span>

          <code
            className="kw-inline-math-source"
            ref={contentRef}
          />
        </span>
      );
    },
  },
);
