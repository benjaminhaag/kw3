import { SyntaxHighlightingExtension } from '@blocknote/core/extensions';
import { createHighlighter } from 'shiki';
import { theme } from '../themes';

export const syntaxHighlighting = SyntaxHighlightingExtension({
  createHighlighter: () =>
    createHighlighter({
      themes: [
        theme === 'dark' ? 'github-dark' : 'github-light',
      ],
      langs: [],
    }),
});