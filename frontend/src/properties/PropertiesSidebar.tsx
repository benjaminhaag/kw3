import { UserSetInput } from './UserSetInput';
import { useId, useState, type ReactNode } from 'react';
import { RotateCcw, X } from 'lucide-react';
import { cn } from 'cn';
import { ROOT_ID, type MetadataField, type MetadataValue } from '@/api/fileApi';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getFileType } from '@/lib/fileTypes';
import { useProperties, type SessionView } from './context';
import {
    addTag,
    inputFor,
    describeValue,
    parseField,
    plainText,
    removeTag,
    sameValue,
    type Draft,
    type FieldDraft,
} from './metadataModel';
import { SidebarFrame } from '@/layout/SidebarFrame';

export const SIDEBAR_ID = 'properties-sidebar';

const controlClass =
    'w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base outline-none ' +
    'placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 ' +
    'disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive ' +
    'aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:disabled:bg-input/80 ' +
    'dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40';
const wrap = '[overflow-wrap:anywhere]';

export function PropertiesSidebar() {
    const { open, setOpen, width, setWidth, view, active } = useProperties();
    return (
        <SidebarFrame
            id={SIDEBAR_ID}
            side="right"
            label="Properties"
            noun="properties"
            open={open}
            setOpen={setOpen}
            width={width}
            setWidth={setWidth}
            railNotice={view?.dirty === true ? 'unsaved changes' : null}
        >
            {view ? <SessionPanel view={view} /> : (
                <div className="flex-1 p-3 text-sm text-muted-foreground">
                    {active ? 'Loading…' : 'Nothing selected.'}
                </div>
            )}
        </SidebarFrame>
    );
}

function SessionPanel({ view }: { view: SessionView }) {
    const { save, discard } = useProperties();
    const { session } = view;
    const formId = useId();
    return (
        <>
            <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
                <Notices view={view} />
                {session.load === 'loading' && !session.baseline && (
                    <p className="p-3 text-sm text-muted-foreground">Loading…</p>
                )}
                {session.draft && session.baseline && !session.readOnly && (
                    <form
                        id={formId}
                        aria-label="Entry properties"
                        onSubmit={event => {
                            event.preventDefault();
                            void save();
                        }}
                    >
                        <fieldset disabled={!view.editable} className="min-w-0 space-y-4 p-3">
                            <GenericFields view={view} />
                            {view.fields.length > 0 && (
                                <div className="space-y-4 border-t pt-4">
                                    <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                                        {getFileType(session.entryType).label}
                                    </h3>
                                    {view.fields.map(field => (
                                        <FieldEditor key={field.key} field={field} view={view} />
                                    ))}
                                </div>
                            )}
                        </fieldset>
                        <Unsupported view={view} />
                    </form>
                )}
                <TechnicalInfo view={view} />
            </div>
            {!session.readOnly && <div className="shrink-0 space-y-2 border-t p-3">
                <p role="status" aria-live="polite" className={cn('text-xs text-muted-foreground', wrap)}>
                    {statusText(view)}
                </p>
                {!session.readOnly && (
                    <div className="flex gap-2">
                        <Button
                            type="button"
                            variant="outline"
                            className="flex-1"
                            disabled={!view.canDiscard}
                            onClick={discard}
                        >
                            Discard
                        </Button>
                        <Button type="submit" form={formId} className="flex-1" disabled={!view.canSave}>
                            {session.save.state === 'saving' ? 'Saving…' : 'Save'}
                        </Button>
                    </div>
                )}
            </div>}
        </>
    );
}

function statusText(view: SessionView): string {
    const { session } = view;
    if (session.readOnly) return 'Read-only.';
    if (session.save.state === 'saving') return 'Saving…';
    if (session.save.state === 'checking') return 'Checking whether the changes were saved…';
    if (session.conflict) return 'Conflict: resolve it before saving.';
    if (session.load === 'missing' || session.load === 'forbidden') return 'Not available. Saving is disabled.';
    if (session.load === 'loading' && !session.baseline) return 'Loading…';
    if (session.load === 'error') return 'Could not load.';
    if (['error', 'locked', 'uncertain'].includes(session.save.state) && session.save.message) {
        return session.save.message;
    }
    if (view.invalid && view.dirty) return 'Unsaved changes. Fix the highlighted fields.';
    if (view.dirty && !view.verified) return 'Unsaved changes. Saving is disabled until the entry is verified.';
    if (view.dirty) return 'Unsaved changes.';
    if (session.save.state === 'saved') return 'Saved.';
    return 'No unsaved changes.';
}

function Notice({ tone = 'info', children }: { tone?: 'info' | 'warning' | 'error'; children: ReactNode }) {
    return (
        <div
            role={tone === 'info' ? 'note' : 'alert'}
            className={cn('m-3 mb-0 space-y-2 rounded-lg border p-2.5 text-sm', wrap,
                tone === 'error' && 'border-destructive/50 text-destructive',
                tone === 'warning' && 'border-amber-500/50')}
        >
            {children}
        </div>
    );
}

function Notices({ view }: { view: SessionView }) {
    const { reload, reviewConflict, discard, checkSaveOutcome, active } = useProperties();
    const { session } = view;
    const name = session.descriptor?.name || session.entryId;
    return (
        <>
            {view.pinned && (
                <Notice tone="warning">
                    <p>These unsaved properties belong to “{name}”, which {active?.searching ? 'is no longer in these results.' : 'is no longer the current selection.'}
                        Save or discard them to continue.</p>
                </Notice>
            )}
            {(session.load === 'missing' || session.load === 'forbidden') && (
                <Notice tone="error">
                    <p>{session.loadMessage}</p>
                    {view.dirty && <p>Your unsaved changes are shown read-only. Discard them to continue.</p>}
                    <Button size="sm" variant="outline" onClick={reload}>Check again</Button>
                </Notice>
            )}
            {session.load === 'error' && (
                <Notice tone="error">
                    <p>{session.loadMessage}</p>
                    <Button size="sm" variant="outline" onClick={reload}>Retry</Button>
                </Notice>
            )}
            {session.refreshFailed && session.load === 'ready' && (
                <Notice tone="warning">
                    <p>Not verified: {session.loadMessage} Saving is disabled.</p>
                    <Button size="sm" variant="outline" onClick={reload}>Retry</Button>
                </Notice>
            )}
            {!view.pinned && !session.refreshFailed && session.load === 'ready' && !view.verified &&
                !session.readOnly && session.etag !== null && (
                <Notice><p>Verifying the current location… Saving is disabled meanwhile.</p></Notice>
            )}
            {session.load === 'ready' && session.etag === null && !session.readOnly && (
                <Notice tone="error"><p>The server did not provide a validator. Saving is disabled.</p></Notice>
            )}
            {session.remote && !session.conflict && (
                <Notice tone="warning">
                    <p>These properties were changed elsewhere. Your changes are kept.</p>
                    <Button size="sm" variant="outline" onClick={reviewConflict}>Review changes</Button>
                </Notice>
            )}
            {session.save.state === 'uncertain' && (
                <Notice tone="warning">
                    <p>{session.save.message}</p>
                    <Button size="sm" variant="outline" onClick={checkSaveOutcome}>Check server state</Button>
                </Notice>
            )}
            {session.serverErrors.form && (
                <Notice tone="error"><p>{session.serverErrors.form}</p></Notice>
            )}
            {session.conflict && <ConflictPanel view={view} onDiscard={discard} />}
        </>
    );
}

function ConflictPanel({ view, onDiscard }: { view: SessionView; onDiscard: () => void }) {
    const { reviewConflict, keepLocalChanges } = useProperties();
    const { session } = view;
    const conflict = session.conflict;
    if (!conflict) return null;
    const intro = conflict.reason === 'uncertain'
        ? 'It is unclear whether your last save was applied. Compare your changes with the current server state.'
        : 'These properties were changed elsewhere. Your changes have not been saved.';
    if (conflict.state === 'loading') {
        return <Notice tone="warning"><p>{intro}</p><p>Loading the current server state…</p></Notice>;
    }
    if (conflict.state === 'error') {
        return (
            <Notice tone="error">
                <p>{intro}</p>
                <p>{conflict.message} Your changes are kept.</p>
                <Button size="sm" variant="outline" onClick={reviewConflict}>Load server state</Button>
            </Notice>
        );
    }
    const modified = view.changes?.modified ?? [];
    return (
        <Notice tone="warning">
            <p>{intro}</p>
            <div className="space-y-2">
                {modified.map(path => (
                    <ConflictRow key={path} path={path} view={view} server={conflict.server} />
                ))}
            </div>
            <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={keepLocalChanges}>Keep my changes</Button>
                <Button size="sm" variant="outline" onClick={onDiscard}>Use server version</Button>
            </div>
            <p className="text-xs text-muted-foreground">
                “Keep my changes” applies only the fields you changed to the server version.
                Save afterwards to store them.
            </p>
        </Notice>
    );
}

function ConflictRow({ path, view, server }: {
    path: string;
    view: SessionView;
    server: NonNullable<SessionView['session']['baseline']>;
}) {
    const { session } = view;
    const baseline = session.baseline!;
    const draft = session.draft!;
    let label: string;
    let original: string;
    let mine: string;
    let theirs: string;
    const text = (value: string | null) => value === null ? 'Empty' : value;
    const tags = (value: readonly string[]) => value.length ? value.join(', ') : 'None';
    if (path === 'title' || path === 'description') {
        label = path === 'title' ? 'Title' : 'Description';
        original = text(baseline[path]);
        mine = text(plainText(draft[path]));
        theirs = text(server[path]);
    } else if (path === 'tags') {
        label = 'Tags';
        original = tags(baseline.tags);
        mine = tags(draft.tags);
        theirs = tags(server.tags);
    } else {
        const key = path.slice('metadata.'.length);
        const field = view.fields.find(item => item.key === key);
        label = field?.label ?? key;
        const describe = (explicit: Record<string, MetadataValue>) =>
            explicit[key] === undefined ? 'Not set' : describeValue(field, explicit[key]);
        original = describe(baseline.metadata);
        const parsed = field ? parseField(field, draft.fields[key]) : null;
        mine = !parsed ? '' : parsed.state === 'value' ? describeValue(field, parsed.value)
            : parsed.state === 'unset' ? 'Not set' : 'Invalid';
        theirs = describe(server.metadata);
    }
    return (
        <dl className={cn('grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 text-xs', wrap)}>
            <dt className="col-span-2 font-medium">{label}</dt>
            <dt className="text-muted-foreground">Original</dt><dd>{original}</dd>
            <dt className="text-muted-foreground">Yours</dt><dd>{mine}</dd>
            <dt className="text-muted-foreground">Server</dt><dd>{theirs}</dd>
        </dl>
    );
}

function errorFor(view: SessionView, path: string): string | undefined {
    return view.session.serverErrors[path] ?? view.changes?.errors[path];
}

function Label({ htmlFor, children }: { htmlFor: string; children: ReactNode }) {
    return <label htmlFor={htmlFor} className="text-sm font-medium">{children}</label>;
}

function FieldError({ id, message }: { id: string; message?: string }) {
    if (!message) return null;
    return <p id={id} className={cn('text-xs text-destructive', wrap)}>{message}</p>;
}

function StringSetInput({ id, label, values, onChange, error, tags = false, required, descriptionId }: {
    id: string;
    label: string;
    values: string[];
    onChange: (values: string[]) => void;
    error?: string;
    tags?: boolean;
    required?: boolean;
    descriptionId?: string;
}) {
    const [input, setInput] = useState('');
    const [localError, setLocalError] = useState<string>();
    const message = localError ?? error;
    function submit() {
        const result = addTag(values, input, tags ? 'tag' : 'value');
        if ('error' in result) return setLocalError(result.error);
        setLocalError(undefined);
        setInput('');
        onChange(result.tags);
    }
    return (
        <>
            {values.length > 0 && (
                <ul aria-label={label} className="flex flex-wrap gap-1.5">
                    {values.map(item => (
                        <li key={item} className="flex max-w-full min-w-0 items-center gap-1 rounded-md bg-muted py-0.5 pr-0.5 pl-2 text-xs">
                            <span className={cn('min-w-0', wrap)}>{item}</span>
                            <Button type="button" variant="ghost" size="icon-xs"
                                aria-label={`Remove ${tags ? 'tag' : label} ${item}`}
                                onClick={() => onChange(removeTag(values, item))}>
                                <X />
                            </Button>
                        </li>
                    ))}
                </ul>
            )}
            <div className="flex gap-1.5">
                <Input id={id} value={input} placeholder={tags ? 'Add a tag' : 'Add a value'}
                    aria-invalid={!!message} aria-required={required}
                    aria-describedby={[descriptionId, message && id + 'error'].filter(Boolean).join(' ') || undefined}
                    onChange={event => {
                        setInput(event.target.value);
                        setLocalError(undefined);
                    }}
                    onKeyDown={event => {
                        if (event.key === 'Enter') {
                            event.preventDefault();
                            submit();
                        }
                    }}
                />
                <Button type="button" variant="outline" aria-label={tags ? 'Add' : `Add ${label}`} onClick={submit}>Add</Button>
            </div>
            <FieldError id={id + 'error'} message={message} />
        </>
    );
}

function GenericFields({ view }: { view: SessionView }) {
    const { updateDraft } = useProperties();
    const draft = view.session.draft!;
    const id = useId();
    const titleError = errorFor(view, 'title');
    const descriptionError = errorFor(view, 'description');

    return (
        <>
            <div className="space-y-1.5">
                <Label htmlFor={id + 'title'}>Title</Label>
                <Input
                    id={id + 'title'}
                    value={draft.title}
                    aria-invalid={!!titleError}
                    aria-describedby={titleError ? id + 'title-error' : undefined}
                    onChange={event => {
                        const value = event.target.value;
                        updateDraft(current => ({ ...current, title: value }));
                    }}
                />
                <FieldError id={id + 'title-error'} message={titleError} />
            </div>
            <div className="space-y-1.5">
                <Label htmlFor={id + 'description'}>Description</Label>
                <textarea
                    id={id + 'description'}
                    rows={4}
                    value={draft.description}
                    aria-invalid={!!descriptionError}
                    aria-describedby={descriptionError ? id + 'description-error' : undefined}
                    className={cn(controlClass, 'min-h-16 resize-y')}
                    onChange={event => {
                        const value = event.target.value;
                        updateDraft(current => ({ ...current, description: value }));
                    }}
                />
                <FieldError id={id + 'description-error'} message={descriptionError} />
            </div>
            <div className="space-y-1.5">
                <Label htmlFor={id + 'tag'}>Tags</Label>
                <StringSetInput id={id + 'tag'} label="Tags" values={draft.tags} tags
                    error={errorFor(view, 'tags')}
                    onChange={tags => updateDraft(current => ({ ...current, tags }))} />
            </div>
        </>
    );
}

function FieldEditor({ field, view }: { field: MetadataField; view: SessionView }) {
    const { updateDraft } = useProperties();
    const id = useId();
    const draft = view.session.draft!;
    const state = draft.fields[field.key] ?? { explicit: false };
    const parsed = parseField(field, state);
    const error = errorFor(view, 'metadata.' + field.key);
    const optional = !field.required;
    const hasDefault = field.default !== undefined;
    const describedBy = [field.description ? id + 'help' : null, error ? id + 'error' : null]
        .filter(Boolean).join(' ') || undefined;

    const set = (next: FieldDraft) =>
        updateDraft((current: Draft) => ({ ...current, fields: { ...current.fields, [field.key]: next } }));
    // Empty text means "no explicit value" for free-form inputs.
    const setText = (value: string) => set(value === '' ? { explicit: false } : { explicit: true, input: value });

    const common = {
        id: id + 'input',
        'aria-invalid': !!error,
        'aria-describedby': describedBy,
        'aria-required': field.required === true,
    };
    const text = state.explicit && typeof state.input === 'string' ? state.input : '';
    let control: ReactNode;
    switch (field.type) {
        case 'stringSet': {
            const SetInput = field.valueProvider === 'users' ? UserSetInput : StringSetInput;
            const values = state.explicit && Array.isArray(state.input) ? state.input : [];
            control = (
                <>
                    {!values.length && <p className="text-xs text-muted-foreground">{state.explicit ? 'Empty set' : 'Not set'}</p>}
                    <SetInput id={common.id} label={field.label} values={values} error={error}
                        required={field.required} descriptionId={field.description ? id + 'help' : undefined}
                        onChange={input => set({ explicit: true, input })} />
                </>
            );
            break;
        }
        case 'select': {
            // The registry permits an empty string as an option value.
            let unset = '';
            while (field.options.some(option => option.value === unset)) unset += '_';
            control = (
                <select
                    {...common}
                    className={cn(controlClass, 'h-8')}
                    value={state.explicit ? String(state.input) : unset}
                    onChange={event => set(event.target.value === unset
                        ? { explicit: false }
                        : { explicit: true, input: event.target.value })}
                >
                    {optional && <option value={unset}>Not set</option>}
                    {field.options.map(option => (
                        <option key={option.value} value={option.value}>
                            {option.label}{option.value === field.default ? ' (Default)' : ''}
                        </option>
                    ))}
                </select>
            );
            break;
        }
        case 'boolean':
            control = (
                <select
                    {...common}
                    className={cn(controlClass, 'h-8')}
                    value={state.explicit ? String(state.input === true) : ''}
                    onChange={event => set(event.target.value === ''
                        ? { explicit: false }
                        : { explicit: true, input: event.target.value === 'true' })}
                >
                    {optional && <option value="">Not set</option>}
                    <option value="true">Yes</option>
                    <option value="false">No</option>
                </select>
            );
            break;
        case 'text':
            control = (
                <textarea
                    {...common}
                    rows={3}
                    className={cn(controlClass, 'min-h-14 resize-y')}
                    value={text}
                    onChange={event => setText(event.target.value)}
                />
            );
            break;
        case 'number':
            control = (
                <Input
                    {...common}
                    inputMode="decimal"
                    value={text}
                    onChange={event => setText(event.target.value)}
                />
            );
            break;
        case 'date':
            control = (
                <Input
                    {...common}
                    type="date"
                    min="0001-01-01"
                    max="9999-12-31"
                    value={text}
                    onChange={event => setText(event.target.value)}
                />
            );
            break;
        default:
            control = (
                <Input {...common} value={text} onChange={event => setText(event.target.value)} />
            );
    }

    const showReset = hasDefault
        ? parsed.state !== 'value' || !sameValue(parsed.value, field.default)
        : optional && state.explicit;
    return (
        <div className="space-y-1.5" data-field={field.key}>
            <div className="flex min-w-0 items-center gap-2">
                <Label htmlFor={id + 'input'}>
                    {field.label}{field.required && <span aria-hidden="true"> *</span>}
                </Label>
                {field.type === 'stringSet' && optional && hasDefault && state.explicit && (
                    <Button type="button" variant="ghost" size="icon-xs" aria-label={`Unset ${field.label}`}
                        onClick={() => set({ explicit: false })}><X /></Button>
                )}
                {showReset && (
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        className="ml-auto"
                        aria-label={hasDefault ? `Reset ${field.label} to default` : `Unset ${field.label}`}
                        title={hasDefault ? 'Reset to default' : 'Unset'}
                        onClick={() => set(field.default === undefined
                            ? { explicit: false }
                            : { explicit: true, input: inputFor(field, field.default) })}
                    >
                        <RotateCcw />
                    </Button>
                )}
            </div>
            {control}
            {field.description && (
                <p id={id + 'help'} className={cn('text-xs text-muted-foreground', wrap)}>{field.description}</p>
            )}
            {field.type !== 'stringSet' && <FieldError id={id + 'error'} message={error} />}
        </div>
    );
}

function Unsupported({ view }: { view: SessionView }) {
    const { session } = view;
    const known = new Set(view.fields.map(field => field.key));
    const unknownStored = Object.keys(session.baseline?.metadata ?? {}).filter(key => !known.has(key));
    if (!view.unsupported.length && !unknownStored.length) return null;
    const value = (key: string) => JSON.stringify(session.baseline?.metadata[key]) ?? 'not set';
    return (
        <Notice tone="warning">
            <p>Some fields cannot be edited here. They are kept unchanged and never sent.</p>
            <ul className="list-disc space-y-1 pl-4 text-xs">
                {view.unsupported.map(item => (
                    <li key={'u' + item.key}>{item.key}: unsupported type “{item.type}”, {value(item.key)}</li>
                ))}
                {unknownStored
                    .filter(key => !view.unsupported.some(item => item.key === key))
                    .map(key => <li key={'k' + key}>{key}: unknown field, {value(key)}</li>)}
            </ul>
        </Notice>
    );
}

function formatSize(size: number): string {
    if (size < 1024) return `${size} B`;
    const units = ['KB', 'MB', 'GB', 'TB'];
    let value = size / 1024;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit++;
    }
    return `${value.toFixed(1)} ${units[unit]} (${size.toLocaleString()} bytes)`;
}

function TechnicalInfo({ view }: { view: SessionView }) {
    const { session } = view;
    const descriptor = session.descriptor;
    const isRoot = session.entryId === ROOT_ID;
    const type = session.entryType === 'directory' ? 'Folder' : getFileType(session.entryType).label;
    const rows: [string, string][] = [
        ['Name', isRoot ? 'Workspace root' : descriptor?.name ?? '…'],
        ['Type', `${type} (${session.entryType})`],
        ['UUID', session.entryId],
    ];
    if (descriptor?.modifiedDate) {
        const date = new Date(descriptor.modifiedDate);
        rows.push(['Modified', Number.isNaN(date.getTime()) ? descriptor.modifiedDate : date.toLocaleString()]);
    }
    if (session.entryType !== 'directory' && typeof descriptor?.size === 'number') {
        rows.push(['Size', formatSize(descriptor.size)]);
    }
    return (
        <section aria-labelledby="properties-technical" className="space-y-2 border-t p-3">
            <h3 id="properties-technical" className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                Technical information
            </h3>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
                {rows.map(([label, value]) => (
                    <div key={label} className="contents">
                        <dt className="text-muted-foreground">{label}</dt>
                        <dd className={cn(wrap, label === 'UUID' && 'font-mono')}>{value}</dd>
                    </div>
                ))}
            </dl>
        </section>
    );
}
