import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { PanelRightClose, PanelRightOpen, RotateCcw, X } from 'lucide-react';
import { cn } from 'cn';
import { ROOT_ID, type MetadataField, type MetadataValue } from '@/api/fileApi';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getFileType } from '@/lib/fileTypes';
import { useProperties, type SessionView } from './context';
import {
    addTag,
    canReset,
    describeValue,
    parseField,
    plainText,
    removeTag,
    type Draft,
    type FieldDraft,
} from './metadataModel';
import { SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH } from './PropertiesProvider';

export const SIDEBAR_ID = 'properties-sidebar';
/** The content area keeps at least this width; the sidebar shrinks first. */
const MIN_CONTENT_WIDTH = 320;
const KEY_STEP = 16;

const controlClass =
    'w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base outline-none ' +
    'placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 ' +
    'disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive ' +
    'aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:disabled:bg-input/80 ' +
    'dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40';
const wrap = '[overflow-wrap:anywhere]';

function useViewportWidth(): number {
    const [width, setWidth] = useState(() => window.innerWidth);
    useEffect(() => {
        const onResize = () => setWidth(window.innerWidth);
        window.addEventListener('resize', onResize);
        return () => window.removeEventListener('resize', onResize);
    }, []);
    return width;
}

export function PropertiesSidebar() {
    const { open, setOpen, width, setWidth, view, active } = useProperties();
    const viewport = useViewportWidth();
    const max = Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, viewport - MIN_CONTENT_WIDTH));
    const shown = Math.min(width, max);
    const drag = useRef<{ startX: number; startWidth: number } | null>(null);

    if (!open) {
        // Collapsed to a narrow rail: no content, only the expand control.
        const unsaved = view?.dirty === true;
        return (
            <aside
                id={SIDEBAR_ID}
                aria-label="Properties"
                className="flex h-full w-10 shrink-0 flex-col items-center border-l bg-background pt-2"
            >
                <Button
                    variant="ghost"
                    size="icon-sm"
                    className="relative"
                    aria-expanded={false}
                    aria-label={unsaved ? 'Show properties (unsaved changes)' : 'Show properties'}
                    title="Show properties"
                    onClick={() => setOpen(true)}
                >
                    <PanelRightOpen />
                    {unsaved && (
                        <span aria-hidden="true" className="absolute top-0.5 right-0.5 size-2 rounded-full bg-amber-500" />
                    )}
                </Button>
            </aside>
        );
    }

    function onPointerDown(event: PointerEvent<HTMLDivElement>) {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { startX: event.clientX, startWidth: shown };
        // Iframes would otherwise swallow the pointer while resizing.
        document.body.classList.add('kw3-resizing');
    }
    function onPointerMove(event: PointerEvent<HTMLDivElement>) {
        if (!drag.current) return;
        setWidth(Math.min(max, drag.current.startWidth + drag.current.startX - event.clientX));
    }
    function onPointerUp() {
        drag.current = null;
        document.body.classList.remove('kw3-resizing');
    }
    function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
        const step = event.shiftKey ? KEY_STEP * 4 : KEY_STEP;
        const next = event.key === 'ArrowLeft' ? shown + step
            : event.key === 'ArrowRight' ? shown - step
                : event.key === 'Home' ? SIDEBAR_MIN_WIDTH
                    : event.key === 'End' ? max : null;
        if (next === null) return;
        event.preventDefault();
        setWidth(Math.min(max, next));
    }

    return (
        <aside
            id={SIDEBAR_ID}
            aria-label="Properties"
            style={{ width: shown }}
            className="relative flex h-full shrink-0 flex-col border-l bg-background"
        >
            <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize properties sidebar"
                aria-controls={SIDEBAR_ID}
                aria-valuemin={SIDEBAR_MIN_WIDTH}
                aria-valuemax={max}
                aria-valuenow={shown}
                tabIndex={0}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
                onKeyDown={onKeyDown}
                className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize outline-none hover:bg-ring/30 focus-visible:bg-ring/50"
            />
            <div className="flex h-12 shrink-0 items-center gap-2 border-b px-3">
                <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">Properties</h2>
                <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-expanded={true}
                    aria-label="Hide properties"
                    title="Hide properties"
                    onClick={() => setOpen(false)}
                >
                    <PanelRightClose />
                </Button>
            </div>
            {view ? <SessionPanel view={view} /> : (
                <div className="flex-1 p-3 text-sm text-muted-foreground">
                    {active ? 'Loading…' : 'Nothing selected.'}
                </div>
            )}
        </aside>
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
    const { reload, reviewConflict, discard, checkSaveOutcome } = useProperties();
    const { session } = view;
    const name = session.descriptor?.name || session.entryId;
    return (
        <>
            {view.pinned && (
                <Notice tone="warning">
                    <p>These unsaved properties belong to “{name}”, which is no longer the current selection.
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
            explicit[key] === undefined ? 'Default' : describeValue(field, explicit[key]);
        original = describe(baseline.metadata);
        const parsed = field ? parseField(field, draft.fields[key]) : null;
        mine = !parsed ? '' : parsed.state === 'value' ? describeValue(field, parsed.value)
            : parsed.state === 'unset' ? 'Default' : 'Invalid';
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

function GenericFields({ view }: { view: SessionView }) {
    const { updateDraft } = useProperties();
    const draft = view.session.draft!;
    const id = useId();
    const [tag, setTag] = useState('');
    const [tagError, setTagError] = useState<string | null>(null);
    const titleError = errorFor(view, 'title');
    const descriptionError = errorFor(view, 'description');
    const tagsError = tagError ?? errorFor(view, 'tags');

    function submitTag() {
        const result = addTag(draft.tags, tag);
        if ('error' in result) {
            setTagError(result.error);
            return;
        }
        setTagError(null);
        setTag('');
        updateDraft(current => ({ ...current, tags: result.tags }));
    }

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
                {draft.tags.length > 0 && (
                    <ul aria-label="Tags" className="flex flex-wrap gap-1.5">
                        {draft.tags.map(item => (
                            <li
                                key={item}
                                className="flex max-w-full min-w-0 items-center gap-1 rounded-md bg-muted py-0.5 pr-0.5 pl-2 text-xs"
                            >
                                <span className={cn('min-w-0', wrap)}>{item}</span>
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon-xs"
                                    aria-label={`Remove tag ${item}`}
                                    onClick={() => updateDraft(current => ({ ...current, tags: removeTag(current.tags, item) }))}
                                >
                                    <X />
                                </Button>
                            </li>
                        ))}
                    </ul>
                )}
                <div className="flex gap-1.5">
                    <Input
                        id={id + 'tag'}
                        value={tag}
                        placeholder="Add a tag"
                        aria-invalid={!!tagsError}
                        aria-describedby={tagsError ? id + 'tag-error' : undefined}
                        onChange={event => {
                            setTag(event.target.value);
                            setTagError(null);
                        }}
                        onKeyDown={event => {
                            if (event.key === 'Enter') {
                                event.preventDefault();
                                submitTag();
                            }
                        }}
                    />
                    <Button type="button" variant="outline" onClick={submitTag}>Add</Button>
                </div>
                <FieldError id={id + 'tag-error'} message={tagsError} />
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
    const resettable = canReset(field);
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
    const placeholder = hasDefault ? describeValue(field, field.default) : undefined;
    const unsetLabel = hasDefault ? `Default (${describeValue(field, field.default)})` : 'Not set';

    let control: ReactNode;
    switch (field.type) {
        case 'select':
            control = (
                <select
                    {...common}
                    className={cn(controlClass, 'h-8')}
                    value={state.explicit ? String(state.input) : ''}
                    onChange={event => set(event.target.value === ''
                        ? { explicit: false }
                        : { explicit: true, input: event.target.value })}
                >
                    {(resettable || !state.explicit) && <option value="">{unsetLabel}</option>}
                    {field.options.map(option => (
                        <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                </select>
            );
            break;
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
                    {(resettable || !state.explicit) && <option value="">{unsetLabel}</option>}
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
                    placeholder={placeholder}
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
                    placeholder={placeholder}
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
                <Input {...common} value={text} placeholder={placeholder} onChange={event => setText(event.target.value)} />
            );
    }

    const effective = parsed.state === 'value' ? parsed.value : field.default;
    return (
        <div className="space-y-1.5" data-field={field.key}>
            <div className="flex min-w-0 items-center gap-2">
                <Label htmlFor={id + 'input'}>
                    {field.label}{field.required && <span aria-hidden="true"> *</span>}
                </Label>
                <span className="text-xs text-muted-foreground" data-testid="field-state">
                    {state.explicit ? 'Explicit' : hasDefault ? 'Default' : 'Not set'}
                </span>
                {state.explicit && resettable && (
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        className="ml-auto"
                        aria-label={hasDefault ? `Reset ${field.label} to default` : `Unset ${field.label}`}
                        title={hasDefault ? 'Reset to default' : 'Unset'}
                        onClick={() => set({ explicit: false })}
                    >
                        <RotateCcw />
                    </Button>
                )}
            </div>
            {control}
            {field.description && (
                <p id={id + 'help'} className={cn('text-xs text-muted-foreground', wrap)}>{field.description}</p>
            )}
            {!state.explicit && hasDefault && (
                <p className={cn('text-xs text-muted-foreground', wrap)}>
                    Uses the default: {describeValue(field, effective)}
                </p>
            )}
            <FieldError id={id + 'error'} message={error} />
        </div>
    );
}

function Unsupported({ view }: { view: SessionView }) {
    const { session } = view;
    const known = new Set(view.fields.map(field => field.key));
    const unknownStored = Object.keys(session.baseline?.metadata ?? {}).filter(key => !known.has(key));
    const unknownEffective = Object.keys(session.baseline?.effectiveMetadata ?? {})
        .filter(key => !known.has(key) && !unknownStored.includes(key));
    if (!view.unsupported.length && !unknownStored.length && !unknownEffective.length) return null;
    const value = (key: string) => {
        const stored = session.baseline?.metadata[key];
        const effective = session.baseline?.effectiveMetadata[key];
        return stored !== undefined ? `${JSON.stringify(stored)} (explicit)`
            : effective !== undefined ? `${JSON.stringify(effective)} (default)` : 'not set';
    };
    return (
        <Notice tone="warning">
            <p>Some fields cannot be edited here. They are kept unchanged and never sent.</p>
            <ul className="list-disc space-y-1 pl-4 text-xs">
                {view.unsupported.map(item => (
                    <li key={'u' + item.key}>{item.key}: unsupported type “{item.type}”, {value(item.key)}</li>
                ))}
                {[...unknownStored, ...unknownEffective]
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
