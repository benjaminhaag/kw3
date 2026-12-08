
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

    if (filter.extensions !== undefined) {
        const name = entry.name.toLowerCase();

        const matchesExtension = filter.extensions.some(
            extension => name.endsWith(
                `.${extension.toLowerCase()}`,
            ),
        );

        if (!matchesExtension) {
            return false;
        }
    }

    if (filter.exportFormats !== undefined) {
        const fileType = getFileType(entry.name);

        const matchesExportFormat = filter.exportFormats.some(
            format => fileType.exportFormats.includes(format),
        );

        if (!matchesExportFormat) {
            return false;
        }
    }

    return true;
}
