import {
  Plus,
  ChevronDown,
  Folder,
  DiagramFlowHorizontal,
} from 'lucide-react';

import { Button } from '../ui/button';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '../ui/dropdown-menu';

export type CreateEntryType =
  | { type: 'directory' }
  | { type: 'file'; template: string };

interface NewEntryButtonProps {
  onCreate: (entry: CreateEntryType) => void;
}

export function NewEntryButton({
  onCreate,
}: NewEntryButtonProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button />}>
          <Plus />
          New
          <ChevronDown />
      </DropdownMenuTrigger>

      <DropdownMenuContent align="start" className="w-48">
        <DropdownMenuItem
          onClick={() => onCreate({ type: 'directory' })}
        >
          <Folder />
          Folder
        </DropdownMenuItem>

        <DropdownMenuSeparator />

        <DropdownMenuItem
          onClick={() => onCreate({
            type: 'file',
            template: 'blank.drawio',
          })}
        >
          <DiagramFlowHorizontal />
          Blank diagram
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}