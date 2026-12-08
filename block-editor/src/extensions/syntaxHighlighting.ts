import { SyntaxHighlightingExtension } from '@blocknote/core/extensions';
import { createHighlighter } from 'shiki';

export const syntaxHighlighting = SyntaxHighlightingExtension({
    createHighlighter: () =>
        createHighlighter({
            themes: [
                'github-light',
                'github-dark',
            ],
            langs: [],
        }),
});