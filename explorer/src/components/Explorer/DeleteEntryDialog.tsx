import {
    AlertDialog,
    AlertDialogContent,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogCancel,
} from '../ui/alert-dialog';

import { Button } from '../ui/button';

interface DeleteEntryDialogProps {
    name: string;
    open: boolean;
    pending: boolean;
    onOpenChange: (open: boolean) => void;
    onDelete: () => void;
}

export function DeleteEntryDialog({
    name,
    open,
    pending,
    onOpenChange,
    onDelete,
}: DeleteEntryDialogProps) {
    return (
        <AlertDialog open={open} onOpenChange={onOpenChange}>
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>
                        Delete entry?
                    </AlertDialogTitle>

                    <AlertDialogDescription>
                        Are you sure you want to delete "{name}"?
                        This action cannot be undone.
                    </AlertDialogDescription>
                </AlertDialogHeader>

                <AlertDialogFooter>
                    <AlertDialogCancel>
                        Cancel
                    </AlertDialogCancel>

                    <Button
                        variant="destructive"
                        disabled={pending}
                        onClick={onDelete}
                    >
                        Delete
                    </Button>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
}
