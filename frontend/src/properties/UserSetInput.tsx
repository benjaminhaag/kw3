import { useEffect, useRef, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { resolveUsers, searchUsers, type DirectoryUser } from '@/api/fileApi';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { normalizeTags } from './metadataModel';

function caption(user: DirectoryUser) {
    return user.displayName + (user.username ? ' · ' + user.username : '') + ' · ' + user.id.slice(0, 8);
}

export function UserSetInput({ id, label, values, onChange, error, required, descriptionId }: {
    id: string;
    label: string;
    values: string[];
    onChange: (values: string[]) => void;
    error?: string;
    required?: boolean;
    descriptionId?: string;
}) {
    const [known, setKnown] = useState<Record<string, DirectoryUser | null>>({});
    const [failed, setFailed] = useState(false);
    const [attempt, retry] = useState(0);
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const [offset, setOffset] = useState(0);
    const [page, setPage] = useState<{ users: DirectoryUser[]; hasMore: boolean } | null>();
    const [active, setActive] = useState(0);
    const input = useRef<HTMLInputElement>(null);
    const missing = values.filter(key => !Object.hasOwn(known, key)).join(',');
    useEffect(() => {
        if (!missing) return;
        const controller = new AbortController();
        const ids = missing.split(',');
        async function load() {
            const found: Record<string, DirectoryUser | null> = {};
            for (let i = 0; i < ids.length; i += 100) {
                const result = await resolveUsers(ids.slice(i, i + 100), controller.signal);
                for (const user of result.users) found[user.id] = user;
                for (const key of result.missingIds) found[key] = null;
            }
            if (!controller.signal.aborted) {
                setKnown(previous => ({ ...previous, ...found }));
                setFailed(false);
            }
        }
        void load().catch(() => { if (!controller.signal.aborted) setFailed(true); });
        return () => controller.abort();
    }, [missing, attempt]);

    useEffect(() => {
        if (!open) return;
        const controller = new AbortController();
        const timer = setTimeout(async () => {
            try {
                const result = await searchUsers(query, offset, controller.signal);
                if (!controller.signal.aborted) setPage(result);
            } catch {
                if (!controller.signal.aborted) setPage(null);
            }
        }, 200);
        return () => { clearTimeout(timer); controller.abort(); };
    }, [query, offset, open, attempt]);

    function search(text: string, start = 0) {
        if (!open || text !== query || offset !== start) setPage(undefined);
        setQuery(text);
        setOffset(start);
        setActive(0);
        setOpen(true);
    }
    function choose(user: DirectoryUser) {
        setKnown(previous => ({ ...previous, [user.id]: user }));
        onChange(values.includes(user.id) ? values.filter(key => key !== user.id) : normalizeTags([...values, user.id]));
    }
    function again() {
        setFailed(false);
        setPage(undefined);
        retry(n => n + 1);
    }
    const options = page?.users ?? [];
    const list = id + '-users';
    return (
        <div className="space-y-1.5" onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
        }}>
            {!!values.length && (
                <ul aria-label={label} className="flex flex-wrap gap-1.5">
                    {values.map(key => {
                        const user = known[key];
                        const name = user ? caption(user) : user === null ? 'Unknown user · ' + key
                            : failed ? 'Unavailable · ' + key : 'Loading…';
                        return (
                            <li key={key} className="flex min-w-0 max-w-full items-center rounded-md bg-muted pl-2 text-xs">
                                <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
                                <Button type="button" variant="ghost" size="icon-xs" aria-label={'Remove ' + name}
                                    onClick={() => onChange(values.filter(value => value !== key))}><X /></Button>
                            </li>
                        );
                    })}
                </ul>
            )}
            {failed && missing && <Button type="button" variant="outline" onClick={again}>Retry user lookup</Button>}
            <Input ref={input} id={id} role="combobox" autoComplete="off" placeholder="Search users"
                aria-expanded={open} aria-autocomplete="list" aria-controls={open ? list : undefined}
                aria-activedescendant={open && options[active] ? list + active : undefined}
                aria-required={required} aria-invalid={!!error}
                aria-describedby={[descriptionId, error && id + 'error'].filter(Boolean).join(' ') || undefined}
                value={query} onFocus={() => search(query, offset)} onClick={() => search(query, offset)}
                onChange={event => search(event.target.value)}
                onKeyDown={event => {
                    if (event.key === 'Escape') { event.preventDefault(); setOpen(false); }
                    if (event.key === 'Enter') {
                        event.preventDefault();
                        if (!open) search(query);
                        else if (options[active]) choose(options[active]);
                    }
                    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                        event.preventDefault();
                        if (!open) return search(query);
                        if (!options.length) return;
                        const next = (active + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
                        setActive(next);
                        document.getElementById(list + next)?.scrollIntoView({ block: 'nearest' });
                    }
                }} />
            {open && <div className="rounded-md border bg-popover text-sm text-popover-foreground">
                <ul id={list} role="listbox" aria-label={label} aria-multiselectable="true" className="max-h-48 overflow-auto">
                    {options.map((user, index) => (
                        <li id={list + index} key={user.id} role="option" aria-selected={values.includes(user.id)}
                            onMouseDown={event => event.preventDefault()} onClick={() => choose(user)}
                            className={'cursor-pointer p-2 [overflow-wrap:anywhere] hover:bg-accent ' + (active === index ? 'bg-accent' : '')}>
                            {values.includes(user.id) && '✓ '}{caption(user)}
                        </li>
                    ))}
                </ul>
                {page === undefined && <Loader2 aria-label="Loading users" className="m-2 size-4 animate-spin" />}
                {page === null && <Button type="button" variant="ghost" onClick={again}>Search failed. Retry</Button>}
                {page && !options.length && <p className="p-2">No users found.</p>}
                {offset > 0 && <Button type="button" variant="ghost" onClick={() => {
                    input.current?.focus(); search(query, offset - 25);
                }}>Previous</Button>}
                {page?.hasMore && <Button type="button" variant="ghost" onClick={() => {
                    input.current?.focus(); search(query, offset + 25);
                }}>Next</Button>}
            </div>}
            {error && <p id={id + 'error'} className="text-xs text-destructive">{error}</p>}
        </div>
    );
}
