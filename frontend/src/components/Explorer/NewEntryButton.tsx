import {
  Plus,
  ChevronDown,
  Folder,
} from 'lucide-react';

import { Button } from '../ui/button';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '../ui/dropdown-menu';

import { getRegisteredFileTypes } from '@/lib/fileTypes';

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

        {getRegisteredFileTypes().map(fileType => (
            <DropdownMenuItem
                key={fileType.extension}
                onClick={() => onCreate({
                    type: 'file',
                    template: fileType.extension.slice(1),
                })}
            >
                <fileType.icon />
                {fileType.label}
            </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}