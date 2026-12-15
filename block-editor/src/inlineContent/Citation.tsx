import { createReactInlineContentSpec } from '@blocknote/react';
import { CitationLabel } from './CitationLabel';

export const citation = createReactInlineContentSpec(
    {
        type: 'citation',
        propSchema: { fileId: { default: '' } },
        content: 'none',
    },
    {
        render: ({ inlineContent }) => (
            <span contentEditable={false}><CitationLabel fileId={inlineContent.props.fileId} /></span>
        ),
        // BlockNote adds the inline type and fileId data attributes on copy.
        toExternalHTML: () => <span>[Citation]</span>,
    },
);
