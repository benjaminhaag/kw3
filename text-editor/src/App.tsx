import '@blocknote/core/fonts/inter.css'
import '@blocknote/shadcn/style.css'

import { FormattingToolbarController, useCreateBlockNote } from '@blocknote/react'
import { BlockNoteView } from '@blocknote/shadcn'

import { schema } from './schema'
import { restrictNesting } from './extensions/restrictNesting'
import { EditorFormattingToolbar } from './EditorFormattingToolbar'
import { syntaxHighlighting } from './extensions/syntaxHighlighting'
import { theme } from './themes'

import 'katex/dist/katex.min.css';
import { EditorSlashMenu } from './EditorSlashMenu'
import { inlineMathNavigation } from './extensions/inlineMathNavigation'

export default function App() {
  const editor = useCreateBlockNote({
    schema,
    extensions: [
      restrictNesting,
      syntaxHighlighting,
      inlineMathNavigation
    ]
  });
  return (
    <div>
      <BlockNoteView
        editor={editor}
        theme={theme}
        formattingToolbar={false}
        slashMenu={false}
      >
        <FormattingToolbarController
          formattingToolbar={EditorFormattingToolbar}
        />
        <EditorSlashMenu />
      </BlockNoteView>
    </div>
  )
}