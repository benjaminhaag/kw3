import {
    DEFAULT_LINK_PROTOCOL,
    VALID_LINK_PROTOCOLS,
} from '@blocknote/core/extensions';
import type { EntryMetadata, FileTypeRegistry } from './fileApi';
import { getFileType } from './itemTypes.ts';
import { createItemUrl, parseItemUrl } from './itemUrl.ts';
import type { ExplorerFilter } from './components/ExplorerHost/protocol';

export const LINK_TAB = 'Link';
export const REFERENCE_TAB = 'Reference';

// Only block documents can be referenced; directories stay navigable.
export const REFERENCE_FILTER: ExplorerFilter = {
    extensions: ['block'],
};

export type ReferenceTargetProblem = 'missing' | 'unavailable';

// New links start on the Reference tab; existing URL links keep the Link tab.
export function getLinkDialogTab(url: string): string {
    return url && !parseItemUrl(url) ? LINK_TAB : REFERENCE_TAB;
}

// Same rule as BlockNote's link form (prefix the default protocol unless the
// URL starts with a known one), except that internal references are kept.
export function normalizeLinkUrl(url: string): string {
    const id = parseItemUrl(url.trim());

    if (id) {
        return createItemUrl(id);
    }

    return VALID_LINK_PROTOCOLS.some(protocol => url.startsWith(protocol))
        ? url
        : `${DEFAULT_LINK_PROTOCOL}://${url}`;
}

export function isReferenceTarget(entry: EntryMetadata): boolean {
    return entry.type === 'file' &&
        REFERENCE_FILTER.extensions!.some(
            extension => entry.name.toLowerCase().endsWith(`.${extension}`),
        );
}

// References point at the item ID, so renaming or moving the target keeps
// them valid.
export function createReferenceUrl(entry: EntryMetadata): string {
    return createItemUrl(entry.id);
}

export function getReferenceName(
    entry: EntryMetadata,
    registry: FileTypeRegistry | null,
): string {
    const index = entry.name.lastIndexOf('.');
    const fileType = registry && getFileType(entry.name, registry);

    return index > 0 && fileType?.hideExtension !== false
        ? entry.name.slice(0, index)
        : entry.name;
}

// Text the user selected or typed wins; otherwise the link shows the name of
// the referenced document.
export function getReferenceText(text: string, name: string): string {
    return text.trim() ? text : name;
}

export function getReferenceTargetProblem(
    error: unknown,
): ReferenceTargetProblem {
    return error instanceof Error &&
        (error as Error & { status?: unknown }).status === 404
        ? 'missing'
        : 'unavailable';
}

export function describeReferenceTargetProblem(
    problem: ReferenceTargetProblem,
): string {
    return problem === 'missing'
        ? 'The referenced document no longer exists.'
        : 'The referenced document is currently unavailable.';
}
