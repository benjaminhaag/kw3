import { useState } from 'react';
import type { EditorSession } from './useEditorHost';
import { useSourceFile } from './useSourceFile';
import { displayDate, fields, parseDateInput, sourceTypes } from './source';
import type { Person, SourceType } from './source';

function Names({ label, people, change }: {
    label: string;
    people: Person[];
    change: (people: Person[]) => void;
}) {
    function update(index: number, person: Person) {
        change(people.map((current, position) => position === index ? person : current));
    }

    return (
        <fieldset className="names">
            <legend>{label}</legend>
            {people.map((person, index) => (
                <div className="person" key={index}>
                    {person.literal !== undefined ? (
                        <label>Name <input value={person.literal} onChange={event =>
                            update(index, { ...person, literal: event.target.value })} /></label>
                    ) : (
                        <>
                            <label>Given name <input value={person.given ?? ''} onChange={event =>
                                update(index, { ...person, given: event.target.value })} /></label>
                            <label>Family name <input value={person.family ?? ''} onChange={event =>
                                update(index, { ...person, family: event.target.value })} /></label>
                        </>
                    )}
                    <button type="button" onClick={() => change(people.filter((_, position) => position !== index))}>
                        Remove
                    </button>
                </div>
            ))}
            {label !== 'Organizations' && (
                <button type="button" onClick={() => change([...people, { given: '', family: '' }])}>
                    Add person
                </button>
            )}
            <button type="button" onClick={() => change([...people, { literal: '' }])}>Add organization</button>
        </fieldset>
    );
}

export function SourceEditor({ id, accessToken, theme }: EditorSession) {
    const [invalidDates, setInvalidDates] = useState<Partial<Record<'issued' | 'accessed', string>>>({});
    const invalid = Object.keys(invalidDates).length > 0;
    const { draft, setDraft, dirty, leave, loadError, status, saveError, save, reload } =
        useSourceFile(id, accessToken, invalid);

    function setField(key: string, value: unknown) {
        setDraft(current => {
            if (!current) return current;
            const source = { ...current.source, [key]: value };
            if (value === undefined) delete source[key];
            return { ...current, source };
        });
    }

    function changeDate(key: 'issued' | 'accessed', text: string) {
        const parts = parseDateInput(text);
        setInvalidDates(current => {
            const next = { ...current };
            if (!text || parts) delete next[key];
            else next[key] = text;
            return next;
        });
        if (parts) {
            const date = { ...draft?.source[key], 'date-parts': [parts] };
            delete date.literal;
            delete date.raw;
            setField(key, date);
        } else if (!text) {
            setField(key, undefined);
        }
    }

    function downloadDraft() {
        const url = URL.createObjectURL(new Blob([JSON.stringify(draft, null, 2)], { type: 'application/json' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = id + '-draft.cite';
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    return (
        <main data-theme={theme}>
            <h1>Source Editor</h1>
            {loadError && <p role="alert">{loadError} <button onClick={reload}>Reload source</button></p>}
            {!draft && !loadError && <p role="status">Loading source...</p>}
            {draft && (
                <>
                    <fieldset disabled={leave !== null} className="source-fields">
                        <label>Source type
                            <select value={draft.source.type} disabled={invalid}
                                onChange={event => setField('type', event.target.value as SourceType)}>
                                {Object.entries(sourceTypes).map(([type, [label]]) =>
                                    <option key={type} value={type}>{label}</option>,
                                )}
                            </select>
                        </label>
                        {sourceTypes[draft.source.type].slice(1).map(field => {
                            if (!(field in fields)) return null;
                            const [key, label] = fields[field as keyof typeof fields];
                            if (key === 'author' || key === 'editor') {
                                return <Names key={key} label={label} people={draft.source[key] ?? []}
                                    change={people => setField(key, people.length ? people : undefined)} />;
                            }
                            if (key === 'issued' || key === 'accessed') {
                                return (
                                    <label key={key}>{label}
                                        <input placeholder="YYYY-MM-DD" aria-invalid={invalidDates[key] !== undefined}
                                            value={invalidDates[key] ?? displayDate(draft.source[key])}
                                            onChange={event => changeDate(key, event.target.value)} />
                                    </label>
                                );
                            }
                            return (
                                <label key={key}>{label}
                                    <input value={String(draft.source[key] ?? '')}
                                        onChange={event => setField(key, event.target.value || undefined)} />
                                </label>
                            );
                        })}
                    </fieldset>
                    {invalid && <p role="alert">Enter a valid date as YYYY, YYYY-MM or YYYY-MM-DD, or clear the field.</p>}
                    <footer>
                        <button disabled={!dirty || invalid || status === 'saving' || status === 'paused' ||
                            status === 'conflict' || leave !== null} onClick={() => void save()}>Save</button>
                        <span role="status">{saveError || (status === 'saving' ? 'Saving...' : dirty ? 'Unsaved changes' : 'Saved')}</span>
                        {status === 'conflict' && (
                            <>
                                <button disabled={invalid} onClick={downloadDraft}>Download draft</button>
                                <button onClick={reload}>Reload source</button>
                            </>
                        )}
                    </footer>
                </>
            )}
        </main>
    );
}
