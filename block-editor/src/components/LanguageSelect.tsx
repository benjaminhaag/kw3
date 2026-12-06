import { Combobox } from '@base-ui/react/combobox';

type Language = {
  id: string;
  name: string;
  aliases?: string[];
};

type LanguageSelectProps = {
  languages: Language[];
  value: string;
  onChange: (value: string) => void;
};

export function LanguageSelect({
  languages,
  value,
  onChange,
}: LanguageSelectProps) {
  const selected = languages.find(
    (language) => language.id === value,
  ) ?? null;

  return (
    <Combobox.Root
      items={languages}
      value={selected}
      itemToStringLabel={(item) => item.name}
      itemToStringValue={(item) => item.id}
      onValueChange={(item) => {
        if (item) {
          onChange(item.id);
        }
      }}
      filter={(item, query) => {
        const search = query.trim().toLowerCase();

        return [
            item.id,
            item.name,
            ...(item.aliases ?? []),
        ].some((value) =>
            value.toLowerCase().includes(search),
        );
      }}
    >
      <Combobox.Trigger
        className="flex items-center gap-2 rounded-md border
                   border-border bg-background px-2 py-1
                   text-xs text-foreground hover:bg-accent"
      >
        <Combobox.Value />
        <Combobox.Icon>▾</Combobox.Icon>
      </Combobox.Trigger>

      <Combobox.Portal>
        <Combobox.Positioner sideOffset={4} align="start">
          <Combobox.Popup
            className="z-50 w-64 rounded-md border border-border
                       bg-popover p-1 text-popover-foreground
                       shadow-md"
          >
            <Combobox.Input
              placeholder="Search languages..."
              className="w-full border-b border-border
                         bg-transparent px-3 py-2 text-sm
                         outline-none"
            />

            <Combobox.Empty
              className="p-3 text-center text-sm"
            >
              No language found.
            </Combobox.Empty>

            <Combobox.List className="max-h-64 overflow-y-auto">
              {(language: Language) => (
                <Combobox.Item
                  key={language.id}
                  value={language}
                  className="flex cursor-pointer items-center
                             justify-between rounded-sm px-3 py-2
                             text-sm data-highlighted:bg-accent
                             data-highlighted:text-accent-foreground"
                >
                  {language.name}
                  <Combobox.ItemIndicator>
                    ✓
                  </Combobox.ItemIndicator>
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}