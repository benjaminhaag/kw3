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

export type CreateEntryType = { type: string };

interface NewEntryButtonProps {
  destination?: string;
  onCreate: (entry: CreateEntryType) => void;
}

export function NewEntryButton({
  onCreate, destination,
}: NewEntryButtonProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button />}>
          <Plus />
          <span className="max-w-40 truncate" title={destination}>{destination ? 'New in ' + destination : 'New'}</span>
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
                key={fileType.id}
                onClick={() => onCreate({
                    type: fileType.id,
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