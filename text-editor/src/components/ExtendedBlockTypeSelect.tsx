import {
  BlockTypeSelect,
  blockTypeSelectItems,
  useBlockNoteEditor,
} from '@blocknote/react';
import { RiInformationLine } from 'react-icons/ri';

export function ExtendedBlockTypeSelect() {
  const editor = useBlockNoteEditor();

  return (
    <BlockTypeSelect
      items={[
        ...blockTypeSelectItems(editor),
        {
          name: 'Callout',
          type: 'callout',
          icon: RiInformationLine,
        },
      ]}
    />
  );
}