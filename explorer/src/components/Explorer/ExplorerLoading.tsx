import { Loader2 } from 'lucide-react';

export function ExplorerLoading() {
    return (
        <div role="status" className="flex h-full items-center justify-center p-4 text-muted-foreground">
            <Loader2 aria-hidden="true" className="size-6 motion-safe:animate-spin" />
            <span className="sr-only">Loading explorer…</span>
        </div>
    );
}
