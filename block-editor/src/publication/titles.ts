import type { SourceState } from './sources';

/** Title of an import without its own: the source's, or its state. */
export function fallbackTitle(source: SourceState): string {
    switch (source.status) {
        case 'loading':
            return 'Loading…';
        case 'invalid':
            return 'Unavailable block';
        case 'wrongType':
            return source.title ?? 'Unsupported item';
        default:
            return source.title ?? 'Unavailable block';
    }
}

/** Fallback of an empty section title. */
export const SECTION_FALLBACK = 'Untitled section';
