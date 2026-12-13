
import type { EntryMetadata } from '@/api/fileApi';
import type { ExplorerFilter } from '../protocol';
import { getFileType } from './fileTypes';

export function matchesEntryFilter(
    entry: EntryMetadata,
    filter?: ExplorerFilter,
): boolean {
    if (entry.type === 'directory' || !filter) {
        return true;
    }

    if (filter.types && !filter.types.includes(entry.type)) {
        return false;
    }

    if (filter.exportFormats !== undefined) {
        const fileType = getFileType(entry.type);

        const matchesExportFormat = filter.exportFormats.some(
            format => fileType.exportFormats.includes(format),
        );

        if (!matchesExportFormat) {
            return false;
        }
    }

    return true;
}
