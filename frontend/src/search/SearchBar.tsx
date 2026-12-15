import { initialSearch, isActive } from './query';
import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ListFilter, RefreshCw, Search, X } from 'lucide-react';
import { ROOT_ID, searchValues, type MetadataField, type ValueSource } from '@/api/fileApi';
import type { ExplorerSearch as Query } from '@/components/ExplorerHost/protocol';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getFileType, getRegisteredFileTypes } from '@/lib/fileTypes';
import { UserSetInput } from '@/properties/UserSetInput';

type Filter = Query['fields'][number];
type Props = {
    query: Query; directoryId: string; change: (next: Query) => Promise<boolean>;
    refresh: () => void; hasMore: boolean; ready: boolean;
};
const selectClass = 'h-8 min-w-0 max-w-full rounded-md border bg-background px-2 text-sm';
const identity = (type: string, key: string) => JSON.stringify([type, key]);
const toggle = (items: string[], item: string) =>
    items.includes(item) ? items.filter(v => v !== item) : [...items, item];

function Choices({ options, values, update }: {
    options: { value: string; label: string }[]; values: string[]; update: (values: string[]) => void;
}) {
    return <div className="flex flex-wrap gap-x-4 gap-y-2">
        {options.map(option => <label key={option.value} className="flex min-w-0 items-center gap-1.5 break-all">
            <input type="checkbox" checked={values.includes(option.value)}
                onChange={() => update(toggle(values, option.value))} />
            {option.label}
        </label>)}
    </div>;
}

function Discovery({ source, scope, values, update }: {
    source: ValueSource; scope: Query['scope']; values: string[]; update: (values: string[]) => void;
}) {
    const [term, setTerm] = useState('');
    const [offset, setOffset] = useState(0);
    const [page, setPage] = useState<{ values: string[]; hasMore: boolean } | null>();
    const [retry, setRetry] = useState(0);
    const kind = source.kind;
    const type = source.kind === 'field' ? source.type : '';
    const field = source.kind === 'field' ? source.key : '';
    useEffect(() => {
        const controller = new AbortController();
        const timer = setTimeout(async () => {
            try {
                const source: ValueSource = kind === 'tags' ? { kind } : { kind, type, key: field };
                const result = await searchValues(scope, source, term, offset, controller.signal);
                if (!controller.signal.aborted) setPage(result);
            } catch {
                if (!controller.signal.aborted) setPage(null);
            }
        }, 200);
        return () => { clearTimeout(timer); controller.abort(); };
    }, [scope, kind, type, field, term, offset, retry]);
    const go = (start: number) => { setOffset(start); setPage(undefined); };
    return <>
        <Input aria-label="Find values" placeholder="Find values" value={term}
            onChange={event => { setTerm(event.target.value); go(0); }} />
        {page === undefined && <span>Loading values…</span>}
        {page === null && <Button variant="outline" onClick={() => setRetry(n => n + 1)}>Lookup failed. Retry</Button>}
        {page && !page.values.length && <span>No values found.</span>}
        {page && <Choices options={page.values.map(value => ({ value, label: value }))} values={values} update={update} />}
        <div className="flex gap-2">
            {offset > 0 && <Button variant="outline" onClick={() => go(offset - 25)}>Previous values</Button>}
            {page?.hasMore && <Button variant="outline" onClick={() => go(offset + 25)}>More values</Button>}
        </div>
    </>;
}

function Range({ field, filter, update }: {
    field: MetadataField; filter?: Filter; update: (filter?: Partial<Filter>) => void;
}) {
    const [range, setRange] = useState(filter?.min !== undefined || filter?.max !== undefined);
    const [low, setLow] = useState(String(filter?.value ?? filter?.min ?? ''));
    const [high, setHigh] = useState(String(filter?.max ?? ''));
    const [error, setError] = useState(false);
    function apply(first: string, last: string, bounds: boolean) {
        setLow(first);
        setHigh(last);
        setRange(bounds);
        const parse = (s: string) => !s ? undefined : field.type === 'number' ? Number(s) : s;
        const min = parse(first);
        const max = bounds ? parse(last) : undefined;
        const invalid = min !== undefined && max !== undefined && min > max;
        setError(invalid);
        if (!invalid) update(min === undefined && max === undefined ? undefined : bounds ? { min, max } : { value: min });
    }
    return <div className="flex flex-wrap items-center gap-2">
        <select className={selectClass} value={range ? 'range' : 'exact'} aria-label="Comparison"
            onChange={event => apply(low, '', event.target.value === 'range')}>
            <option value="exact">Exact</option><option value="range">Inclusive range</option>
        </select>
        <Input className="w-40" type={field.type} step="any" value={low} aria-label={range ? 'Minimum' : 'Value'}
            onChange={event => apply(event.target.value, high, range)} />
        {range && <Input className="w-40" type={field.type} step="any" aria-label="Maximum" value={high}
            onChange={event => apply(low, event.target.value, true)} />}
        {error && <span role="alert">Minimum exceeds maximum. Previous filter still applies.</span>}
    </div>;
}

export function SearchBar({ query, directoryId, change, refresh, ready, hasMore }: Props) {
    const [draft, setDraft] = useState(query);
    const [panel, setPanel] = useState('');
    const [reset, setReset] = useState(0);
    const timer = useRef<number | undefined>(undefined);
    const pending = useRef(false);
    useEffect(() => () => clearTimeout(timer.current), []);
    const types = [...getRegisteredFileTypes(), getFileType('unknown')];
    const groups = types.filter(type => type.metadataFields?.length);
    const fields = groups.flatMap(type => type.metadataFields!.map(field =>
        ({ type: type.id, field, id: identity(type.id, field.key), label: type.label + ' · ' + field.label })));
    const current = fields.find(f => f.id === panel);
    const active = draft.fields.find(f => identity(f.type, f.key) === panel);
    const owner = draft.fields[0]?.type;
    const restricted = owner && draft.types.length > 0 && !draft.types.includes(owner);
    const options = [{ value: 'directory', label: 'Folder' }, ...types.map(t => ({ value: t.id, label: t.label }))];

    function edit(changes: Partial<Query>, delay = false) {
        if (pending.current) return;
        clearTimeout(timer.current);
        let next = { ...draft, offset: 0, ...changes };
        if (isActive(query) && !isActive(next)) next = initialSearch();
        setDraft(next);
        async function commit() {
            if (JSON.stringify(query) === JSON.stringify(next)) return;
            pending.current = true;
            const accepted = await change(next);
            pending.current = false;
            if (!accepted) {
                setDraft(query);
                setReset(n => n + 1);
            }
        }
        if (delay) timer.current = window.setTimeout(() => void commit(), 300);
        else void commit();
    }

    function update(value?: Partial<Filter>, delay = false) {
        if (!current) return;
        const remaining = draft.fields.filter(item => item !== active);
        if (value) remaining.push({ type: current.type, key: current.field.key, ...value });
        edit({ fields: remaining }, delay);
    }
    function multi(values: string[]) { update(values.length ? { values } : undefined); }
    const chips = [
        ...draft.types.map(type => ({ label: options.find(o => o.value === type)?.label ?? type,
            id: 'types', remove: () => edit({ types: toggle(draft.types, type) }) })),
        ...draft.tags.map(tag => ({ label: 'Tag · ' + tag, id: 'tags', remove: () => edit({ tags: toggle(draft.tags, tag) }) })),
        ...draft.fields.map(f => {
            const id = identity(f.type, f.key);
            const definition = fields.find(item => item.id === id);
            const field = definition?.field;
            const value = !f.values ? f.text ?? f.value ?? ((f.min ?? '…') + ' – ' + (f.max ?? '…'))
                : field?.type === 'select' ? field.options.filter(o => f.values!.includes(o.value)).map(o => o.label).join(', ')
                : field?.type === 'stringSet' && field.valueProvider === 'users' ? f.values.length + ' selected'
                : f.values.join(', ');
            return { id, label: definition?.label + ' · ' + value,
                remove: () => { setPanel(''); edit({ fields: draft.fields.filter(item => item !== f) }); } };
        }),
    ];

    return <div className="min-w-0 flex-[1_1_19rem] space-y-2 text-sm">
        <div className="flex flex-wrap items-center gap-1.5">
            <div className="relative min-w-32 flex-1">
                <Search className="absolute left-2 top-2 size-4 text-muted-foreground" />
                <Input type="search" className="pl-8" aria-label="Search workspace" placeholder="Search name, title, description"
                    value={draft.text} onChange={e => edit({ text: e.target.value }, true)} />
            </div>
            <select className={selectClass} aria-label="Search scope" value={draft.scope.mode}
                onChange={event => {
                    const mode = event.target.value as Query['scope']['mode'];
                    edit({ scope: { mode, directoryId: mode === 'workspace' ? ROOT_ID : directoryId } });
                }}>
                <option value="workspace">Entire workspace</option>
                <option value="recursive">Current directory and subdirectories</option>
                <option value="children">Current directory only</option>
            </select>
            <Button variant="outline" size="sm" aria-expanded={!!panel} onClick={() => setPanel(panel ? '' : 'types')}>
                <ListFilter /> Filters
            </Button>
            {isActive(draft) && <Button variant="ghost" size="sm" onClick={() => { setPanel(''); edit(initialSearch()); }}>Clear all</Button>}
            <Button variant="ghost" size="icon-sm" aria-label="Refresh entries" onClick={refresh}><RefreshCw /></Button>
        </div>
        {!!chips.length && <div className="flex flex-wrap gap-1">
            {chips.map((chip, i) => <span className="flex min-w-0 items-center rounded-md bg-muted text-xs" key={i}>
                <button className="min-w-0 truncate px-2 py-1" title={chip.label} onClick={() => setPanel(chip.id)}>{chip.label}</button>
                <Button size="icon-xs" variant="ghost" aria-label={'Remove ' + chip.label} onClick={chip.remove}><X /></Button>
            </span>)}
        </div>}
        {restricted && <p role="alert">Selected types exclude {owner}. Remove the conflicting type or metadata filter to see matches.</p>}
        {owner && !restricted && draft.types.some(t => t !== owner) &&
            <p className="text-xs text-muted-foreground">Only {owner} entries can match these metadata filters.</p>}
        {panel && <section aria-label="Filters" className="space-y-2 rounded-md border p-2" key={reset}
            onKeyDown={e => { if (e.key === 'Escape' && !e.defaultPrevented) setPanel(''); }}>
            <select className={selectClass} aria-label="Choose filter" value={panel} onChange={e => setPanel(e.target.value)}>
                <option value="types">File type</option><option value="tags">Tags</option>
                {groups.map(t => <optgroup key={t.id} label={t.label}>
                    {fields.filter(f => f.type === t.id).map(f =>
                        <option key={f.id} value={f.id} disabled={!!owner && owner !== t.id}>{f.field.label}</option>)}
                </optgroup>)}
            </select>
            {owner && groups.length > 1 && <p className="text-xs text-muted-foreground">
                Only {owner} fields apply. Remove its metadata filters to choose fields of another type.
            </p>}
            {panel === 'types' && <Choices options={options} values={draft.types} update={types => edit({ types })} />}
            {panel === 'tags' && <Discovery key={draft.scope.mode} source={{ kind: 'tags' }} scope={draft.scope}
                values={draft.tags} update={tags => edit({ tags })} />}
            {current && <div key={panel} className="space-y-2">
                {['text', 'string'].includes(current.field.type) && <Input aria-label={current.label} value={active?.text ?? ''}
                    onChange={e => update(e.target.value.trim() ? { text: e.target.value } : undefined, true)} />}
                {current.field.type === 'select' && <Choices options={current.field.options} values={active?.values ?? []} update={multi} />}
                {current.field.type === 'boolean' && <select className={selectClass} aria-label={current.label}
                    value={String(active?.value ?? '')} onChange={e => update(e.target.value ? { value: e.target.value === 'true' } : undefined)}>
                    <option value="">Any</option><option value="true">True</option><option value="false">False</option>
                </select>}
                {current.field.type === 'stringSet' && (current.field.valueProvider === 'users'
                    ? <><label htmlFor="filter-users">{current.label}</label>
                        <UserSetInput id="filter-users" label={current.label} values={active?.values ?? []} onChange={multi} /></>
                    : <Discovery key={draft.scope.mode} scope={draft.scope} source={{ kind: 'field', type: current.type, key: current.field.key }}
                        values={active?.values ?? []} update={multi} />)}
                {['number','date'].includes(current.field.type) && <Range field={current.field} filter={active} update={v => update(v, true)} />}
            </div>}
        </section>}
        {isActive(query) && <div className="flex flex-wrap items-center gap-2">
            <Button size="icon-xs" variant="outline" aria-label="Previous results" disabled={!ready || !query.offset}
                onClick={() => edit({ offset: query.offset - query.limit })}><ChevronLeft /></Button>
            <span className="text-xs">Page {1 + query.offset / query.limit}</span>
            <Button size="icon-xs" variant="outline" aria-label="Next results" disabled={!ready || !hasMore}
                onClick={() => edit({ offset: query.offset + query.limit })}><ChevronRight /></Button>
        </div>}
    </div>;
}
