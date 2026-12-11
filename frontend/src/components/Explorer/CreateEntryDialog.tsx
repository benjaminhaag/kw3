import { useState } from 'react';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '../ui/dialog';

interface CreateEntryDialogProps {
  open: boolean;
  pending: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (name: string) => void;
}

export function CreateEntryDialog({
  open,
  pending,
  onOpenChange,
  onCreate,
}: CreateEntryDialogProps) {
  const [name, setName] = useState('');

  return (
    <Dialog
      open={open}
      onOpenChange={open => {
        if (!open) setName('');
        onOpenChange(open);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New entry</DialogTitle>
        </DialogHeader>

        <form
          className="flex flex-col gap-4"
          onSubmit={event => {
            event.preventDefault();

            if (name.trim()) {
              onCreate(name.trim());
            }
          }}
        >
          <Input
            placeholder="Name"
            aria-label="Name"
            value={name}
            onChange={event => setName(event.target.value)}
            autoFocus
          />

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setName('');
                onOpenChange(false);
              }}
            >
              Cancel
            </Button>

            <Button type="submit" disabled={pending || !name.trim()}>
              Create
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
