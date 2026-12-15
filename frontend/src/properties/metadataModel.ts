// Pure draft model for the Properties Sidebar. No runtime imports, so that
// `node --test` can load it directly (type imports are erased).
import type {
    MetadataDocument,
    MetadataField,
    MetadataPatch,
    MetadataValue,
} from '@/api/fileApi';

export type FieldDraft =
    | { explicit: false }
    | { explicit: true; input: string | boolean | string[] };

/**
 * The local, editable state. Title and description keep the raw text.
 * Tags are always kept normalized. Fields hold the raw input of every
 * supported registry field together with its set/unset state.
 */
export interface Draft {
    title: string;
    description: string;
    tags: string[];
    fields: Record<string, FieldDraft>;
}

export type Parsed =
    | { state: 'unset' }
    | { state: 'value'; value: MetadataValue }
    | { state: 'invalid'; message: string };

export interface UnsupportedField {
    key: string;
    type: string;
}

export interface Changes {
    patch: MetadataPatch;
    /** Semantic difference from the baseline, including invalid input. */
    dirty: boolean;
    /** Local validation messages by path (title, tags, metadata.<key>). */
    errors: Record<string, string>;
    /** Paths that differ from the baseline (title, description, tags, metadata.<key>). */
    modified: string[];
}

const SUPPORTED_TYPES = new Set(['string', 'text', 'select', 'number', 'boolean', 'date', 'stringSet']);

/** Splits registry fields into those this client can edit and the rest. */
export function classifyFields(fields: readonly unknown[] | undefined): {
    supported: MetadataField[];
    unsupported: UnsupportedField[];
} {
    const supported: MetadataField[] = [];
    const unsupported: UnsupportedField[] = [];
    for (const item of fields ?? []) {
        const field = item as Partial<MetadataField> & Record<string, unknown>;
        const key = typeof field?.key === 'string' ? field.key : '';
        const type = typeof field?.type === 'string' ? field.type : String(field?.type);
        const wellFormed = key !== '' && typeof field.label === 'string' &&
            SUPPORTED_TYPES.has(type) &&
            (type !== 'select' || (Array.isArray(field.options) && field.options.length > 0 &&
                field.options.every(option => typeof option?.value === 'string' &&
                    typeof option?.label === 'string')));
        if (wellFormed) supported.push(field as MetadataField);
        else unsupported.push({ key: key || '(unnamed)', type });
    }
    return { supported, unsupported };
}

const encoder = new TextEncoder();

/** Orders strings by their UTF-8 bytes, like the File API. */
export function compareUtf8(a: string, b: string): number {
    const left = encoder.encode(a);
    const right = encoder.encode(b);
    const length = Math.min(left.length, right.length);
    for (let index = 0; index < length; index++) {
        if (left[index] !== right[index]) return left[index] - right[index];
    }
    return left.length - right.length;
}

/** Trim edges, drop empty tags, deduplicate exact matches, sort by UTF-8 bytes. */
export function normalizeTags(tags: readonly string[]): string[] {
    const unique = new Set<string>();
    for (const tag of tags) {
        const trimmed = tag.trim();
        if (trimmed) unique.add(trimmed);
    }
    return [...unique].sort(compareUtf8);
}

export function addTag(tags: readonly string[], input: string, noun = 'tag'):
    { tags: string[] } | { error: string } {
    if (!input.trim()) return { error: `A ${noun} cannot be empty.` };
    if (!plainTextAllowed(input)) return { error: `The ${noun} contains characters that cannot be stored.` };
    return { tags: normalizeTags([...tags, input]) };
}

export function removeTag(tags: readonly string[], tag: string): string[] {
    return tags.filter(item => item !== tag);
}

/** Whitespace-only text is stored as null. Other whitespace is preserved. */
export function plainText(value: string): string | null {
    return value.trim() ? value : null;
}

function plainTextAllowed(value: string): boolean {
    // ES2024: lone surrogates cannot be stored by the server.
    const text = value as string & { isWellFormed?: () => boolean };
    return !value.includes('\0') &&
        (typeof text.isWellFormed !== 'function' || text.isWellFormed());
}

function codePoints(value: string): number {
    let length = 0;
    for (const _point of value) length++;
    return length;
}

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const DATE = /^(?!0000)\d{4}-\d{2}-\d{2}$/;

/** A calendar date YYYY-MM-DD (0001-9999). Parsed as UTC, never shifted. */
export function isCalendarDate(value: string): boolean {
    if (!DATE.test(value)) return false;
    const time = Date.parse(value);
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

/** Converts a stored value into the raw input of its field. */
export function inputFor(field: MetadataField, value: MetadataValue): string | boolean | string[] {
    if (Array.isArray(value)) return normalizeTags(value);
    if (field.type === 'boolean') return value === true;
    return String(value);
}

export function parseField(field: MetadataField, draft: FieldDraft | undefined): Parsed {
    if (!draft || !draft.explicit) {
        return field.required
            ? { state: 'invalid', message: 'This field is required.' }
            : { state: 'unset' };
    }
    const input = draft.input;
    switch (field.type) {
        case 'stringSet':
            if (!Array.isArray(input) || (field.required && !input.length) || input.some(item => !item.trim() || !plainTextAllowed(item))) {
                return { state: 'invalid', message: 'Enter valid, non-empty values.' };
            }
            return { state: 'value', value: normalizeTags(input) };
        case 'boolean':
            return typeof input === 'boolean'
                ? { state: 'value', value: input }
                : { state: 'invalid', message: 'Choose yes or no.' };
        case 'number': {
            const text = typeof input === 'string' ? input.trim() : '';
            if (!NUMBER.test(text)) return { state: 'invalid', message: 'Enter a number.' };
            const value = Number(text);
            if (!Number.isFinite(value)) return { state: 'invalid', message: 'Enter a finite number.' };
            if (field.min !== undefined && value < field.min) {
                return { state: 'invalid', message: `The minimum is ${field.min}.` };
            }
            if (field.max !== undefined && value > field.max) {
                return { state: 'invalid', message: `The maximum is ${field.max}.` };
            }
            return { state: 'value', value: value === 0 ? 0 : value };
        }
        case 'date':
            return typeof input === 'string' && isCalendarDate(input)
                ? { state: 'value', value: input }
                : { state: 'invalid', message: 'Enter a valid date (YYYY-MM-DD).' };
        case 'select':
            return typeof input === 'string' && field.options.some(option => option.value === input)
                ? { state: 'value', value: input }
                : { state: 'invalid', message: 'Choose one of the options.' };
        case 'string':
        case 'text': {
            if (typeof input !== 'string' || !plainTextAllowed(input)) {
                return { state: 'invalid', message: 'The text contains characters that cannot be stored.' };
            }
            const length = codePoints(input);
            if (field.minLength !== undefined && length < field.minLength) {
                return { state: 'invalid', message: `Enter at least ${field.minLength} characters.` };
            }
            if (field.maxLength !== undefined && length > field.maxLength) {
                return { state: 'invalid', message: `Enter at most ${field.maxLength} characters.` };
            }
            return { state: 'value', value: input };
        }
        default:
            return { state: 'invalid', message: 'Unsupported field.' };
    }
}

export function draftFromDocument(document: MetadataDocument, fields: readonly MetadataField[]): Draft {
    const draft: Draft = {
        title: document.title ?? '',
        description: document.description ?? '',
        tags: [...document.tags],
        fields: {},
    };
    for (const field of fields) {
        const value = Object.hasOwn(document.metadata, field.key) ? document.metadata[field.key] : undefined;
        draft.fields[field.key] = value === undefined
            ? { explicit: false }
            : { explicit: true, input: inputFor(field, value) };
    }
    return draft;
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
    return a.length === b.length && a.every((item, index) => item === b[index]);
}

/** Computes the minimal PATCH and the semantic dirty state. */
export function computeChanges(
    baseline: MetadataDocument, draft: Draft, fields: readonly MetadataField[],
): Changes {
    const patch: MetadataPatch = {};
    const errors: Record<string, string> = {};
    const modified: string[] = [];

    for (const key of ['title', 'description'] as const) {
        if (!plainTextAllowed(draft[key])) {
            errors[key] = 'The text contains characters that cannot be stored.';
            modified.push(key);
            continue;
        }
        const value = plainText(draft[key]);
        if (value !== baseline[key]) {
            patch[key] = value;
            modified.push(key);
        }
    }

    const tags = normalizeTags(draft.tags);
    if (!sameList(tags, baseline.tags)) {
        patch.tags = tags;
        modified.push('tags');
    }

    const metadata: Record<string, MetadataValue | null> = {};
    for (const field of fields) {
        const path = 'metadata.' + field.key;
        const parsed = parseField(field, draft.fields[field.key]);
        const stored = Object.hasOwn(baseline.metadata, field.key) ? baseline.metadata[field.key] : undefined;
        if (parsed.state === 'invalid') {
            errors[path] = parsed.message;
            // A required field without a value is unchanged when
            // the baseline has no value either, but it is still invalid.
            if (stored !== undefined || draft.fields[field.key]?.explicit) modified.push(path);
            continue;
        }
        if (parsed.state === 'unset') {
            if (stored !== undefined) {
                metadata[field.key] = null;
                modified.push(path);
            }
        } else if (!sameValue(stored, parsed.value)) {
            metadata[field.key] = parsed.value;
            modified.push(path);
        }
    }
    if (Object.keys(metadata).length) patch.metadata = metadata;

    return { patch, errors, modified, dirty: modified.length > 0 };
}

/** The explicit state the server should hold after applying `patch` to `baseline`. */
export function applyPatch(baseline: MetadataDocument, patch: MetadataPatch): MetadataDocument {
    const metadata = { ...baseline.metadata };
    for (const [key, value] of Object.entries(patch.metadata ?? {})) {
        if (value === null) delete metadata[key];
        else metadata[key] = value;
    }
    return {
        title: patch.title !== undefined ? patch.title : baseline.title,
        description: patch.description !== undefined ? patch.description : baseline.description,
        tags: patch.tags !== undefined ? normalizeTags(patch.tags) : [...baseline.tags],
        metadata,
    };
}

export function sameValue(a: MetadataValue | undefined, b: MetadataValue | undefined): boolean {
    return a === b || (Array.isArray(a) && Array.isArray(b) && sameList(normalizeTags(a), normalizeTags(b)));
}

/** Compares the explicit (stored) parts of two representations. */
export function sameExplicit(
    a: MetadataDocument, b: MetadataDocument,
): boolean {
    const keys = new Set([...Object.keys(a.metadata), ...Object.keys(b.metadata)]);
    return a.title === b.title && a.description === b.description && sameList(a.tags, b.tags) &&
        [...keys].every(key => sameValue(a.metadata[key], b.metadata[key]));
}

/**
 * Rebases the locally modified fields of `draft` onto `server`. Fields the
 * user did not modify take the server state. Tags move as a complete set;
 * stored values and removals retain their draft state.
 */
export function rebaseDraft(
    baseline: MetadataDocument, draft: Draft, server: MetadataDocument, fields: readonly MetadataField[],
): Draft {
    const { modified } = computeChanges(baseline, draft, fields);
    const result = draftFromDocument(server, fields);
    for (const path of modified) {
        if (path === 'title' || path === 'description') result[path] = draft[path];
        else if (path === 'tags') result.tags = [...draft.tags];
        else {
            const key = path.slice('metadata.'.length);
            const local = draft.fields[key];
            if (local) result.fields[key] = { ...local };
        }
    }
    return result;
}

/** Display text for a field value, using option labels for selects. */
export function describeValue(field: MetadataField | undefined, value: MetadataValue | undefined): string {
    if (value === undefined) return 'Not set';
    if (Array.isArray(value)) return value.length ? value.join(', ') : 'Empty set';
    if (field?.type === 'select') {
        return field.options.find(option => option.value === value)?.label ?? String(value);
    }
    if (typeof value === 'boolean') return value ? 'Yes' : 'No';
    return String(value);
}
