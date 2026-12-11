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

interface RenameEntryDialogProps {
    name: string;
    open: boolean;
    pending: boolean;
    onOpenChange: (open: boolean) => void;
    onRename: (name: string) => void;
}

export function RenameEntryDialog({
    name,
    open,
    pending,
    onOpenChange,
    onRename,
}: RenameEntryDialogProps) {

    const [newName, setNewName] = useState(name);

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Rename entry</DialogTitle>
                </DialogHeader>

                <form
                    className="flex flex-col gap-4"
                    onSubmit={event => {
                        event.preventDefault();

                        if (newName.trim() && newName.trim() !== name) {
                            onRename(newName.trim());
                        }
                    }}
                >
                    <Input
                        value={newName}
                        aria-label="Name"
                        onChange={event => setNewName(event.target.value)}
                        onFocus={event => event.target.select()}
                        autoFocus
                    />

                    <DialogFooter>
                        <Button
                            type="button"
                            variant="outline"
                            onClick={() => onOpenChange(false)}
                        >
                            Cancel
                        </Button>

                        <Button
                            type="submit"
                            disabled={
                                pending || !newName.trim() ||
                                newName.trim() === name
                            }
                        >
                            Rename
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
