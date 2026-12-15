import type { ExplorerSearch as Query } from '@/components/ExplorerHost/protocol';
import { ROOT_ID } from '@/api/fileApi';

export function initialSearch(): Query {
    return { scope: { mode: 'workspace', directoryId: ROOT_ID }, text: '', types: [], tags: [], fields: [], limit: 50, offset: 0 };
}
export function isActive(query: Query) {
    return !!(query.text.trim() || query.types.length || query.tags.length || query.fields.length);
}

