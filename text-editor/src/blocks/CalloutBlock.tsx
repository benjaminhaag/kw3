import { Select } from '@base-ui/react';
import { createReactBlockSpec } from '@blocknote/react';
import {
  RiInformationLine,
  RiLightbulbLine,
  RiAlertLine,
  RiErrorWarningLine,
  RiAlarmWarningLine,
} from 'react-icons/ri';

const variants = {
  note: {
    label: 'Note',
    icon: RiInformationLine,
  },
  tip: {
    label: 'Tip',
    icon: RiLightbulbLine,
  },
  important: {
    label: 'Important',
    icon: RiAlertLine,
  },
  warning: {
    label: 'Warning',
    icon: RiErrorWarningLine,
  },
  caution: {
    label: 'Caution',
    icon: RiAlarmWarningLine,
  },
};

type CalloutVariant = keyof typeof variants;

export const calloutBlock = createReactBlockSpec(
  {
    type: 'callout',
    propSchema: {
      variant: {
        default: 'note',
        values: [
          'note',
          'tip',
          'important',
          'warning',
          'caution',
        ] as const,
      },
    },
    content: 'inline',
  },
  {
    render: ({ block, editor, contentRef }) => {
  const variant = variants[block.props.variant];
  const Icon = variant.icon;

  return (
    <div
      className="kw-callout"
      data-variant={block.props.variant}
    >
      <div
        className="kw-callout-header"
        contentEditable={false}
      >
        {editor.isEditable ? (
          <Select.Root
            value={block.props.variant}
            onValueChange={(value) => {
              if (value !== null) {
                editor.updateBlock(block.id, {
                  props: {
                    variant: value as CalloutVariant,
                  },
                });
              }
            }}
          >
            <Select.Trigger className="kw-callout-trigger">
              <Icon />
              <span>{variant.label}</span>
              <Select.Icon>▾</Select.Icon>
            </Select.Trigger>

            <Select.Portal>
              <Select.Positioner
                sideOffset={4}
                align="start"
              >
                <Select.Popup className="kw-callout-popup">
                  {Object.entries(variants).map(
                    ([value, item]) => {
                      const ItemIcon = item.icon;

                      return (
                        <Select.Item
                          key={value}
                          value={value}
                          data-variant={value}
                          className="kw-callout-item"
                        >
                          <ItemIcon />

                          <Select.ItemText>
                            {item.label}
                          </Select.ItemText>

                          <Select.ItemIndicator>
                            ✓
                          </Select.ItemIndicator>
                        </Select.Item>
                      );
                    },
                  )}
                </Select.Popup>
              </Select.Positioner>
            </Select.Portal>
          </Select.Root>
        ) : (
          <>
            <Icon />
            <span>{variant.label}</span>
          </>
        )}
      </div>

      <div
        className="kw-callout-content"
        ref={contentRef}
      />
    </div>
  );
},
  },
)();