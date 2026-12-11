import {
    BasicTextStyleButton,
  FormattingToolbar,
  getFormattingToolbarItems,
} from '@blocknote/react';
import { NestingButton } from './components/NestingButtons';
import { ExtendedBlockTypeSelect } from './components/ExtendedBlockTypeSelect';
import { CreateLinkButton } from './components/LinkButtons';

export function EditorFormattingToolbar() {
  const items = getFormattingToolbarItems().flatMap((item) => {
    if (item.key === 'nestBlockButton') {
      return (
        <NestingButton
          key="nestBlockButton"
          direction="nest"
        />
      );
    }

    if (item.key === 'unnestBlockButton') {
      return (
        <NestingButton
          key="unnestBlockButton"
          direction="unnest"
        />
      );
    }

    if (item.key === 'strikeStyleButton') {
        return [
            item,
            <BasicTextStyleButton
                key="codeStyleButton"
                basicTextStyle="code"
            />
        ]
    }

    if (item.key === 'createLinkButton') {
        return (
            <CreateLinkButton key="createLinkButton" />
        );
    }

    if (item.key === 'blockTypeSelect') {
        return (
            <ExtendedBlockTypeSelect key="blockTypeSelect" />
        );
    }

    return item;
  });

  return (
    <FormattingToolbar>
      {items}
    </FormattingToolbar>
  );
}