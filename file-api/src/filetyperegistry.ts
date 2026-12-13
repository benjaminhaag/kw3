import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseRegistry, type FileTypeConfig, type FileTypeRegistry } from './fileTypeConfig.ts';
import type { MetadataField } from './metadataModel.ts';

export type { FileExportConfig, FileTypeConfig } from './fileTypeConfig.ts';

export interface PublicFileTypeConfig {
    metadataFields?: readonly MetadataField[];
    label: string;
    icon: string;
    editor: string | null;
    exportFormats: readonly string[];
    defaultExportFormat: string;
}

/** Identifiers are registry keys; persisted entries may carry types that are no longer registered. */
export type FileTypeId = string;

const TEMPLATES = new URL('../templates/', import.meta.url);
const DEFAULT_REGISTRY = new URL('../file-types.default.json', import.meta.url);

/**
 * The bundled registry, or a complete replacement named by FILE_API_FILE_TYPES_PATH.
 * Any problem stops the File API before it serves requests: no fallback.
 */
function loadRegistry(): FileTypeRegistry {
    const override = process.env.FILE_API_FILE_TYPES_PATH?.trim();
    const path = override || fileURLToPath(DEFAULT_REGISTRY);
    const source = override ? `override ${path} (FILE_API_FILE_TYPES_PATH)` : 'bundled default';
    let text: string;
    try {
        text = readFileSync(path, 'utf8');
    } catch (error) {
        const code = (error as NodeJS.ErrnoException).code ?? 'unreadable';
        throw new Error(`Cannot read file type registry ${source}: ${code}`, { cause: error });
    }
    return parseRegistry(text, {
        source,
        env: process.env,
        templateExists: name => existsSync(new URL(name, TEMPLATES)),
    });
}

const registry = loadRegistry();

/** A registered type. Use for creating entries and validating requested types. */
export function getFileType(id: string): FileTypeConfig | undefined {
    return typeof id === 'string' && Object.hasOwn(registry, id) ? registry[id] : undefined;
}

/**
 * The behaviour of a persisted entry: its registered type, or `unknown` when the
 * type was removed from the registry. The stored type identifier is never changed.
 */
export function getEffectiveFileType(id: string): FileTypeConfig {
    return getFileType(id) ?? registry.unknown;
}

/** Syntactically valid stored type identifier (registered or not). */
export function isStoredFileType(id: unknown): id is string {
    return typeof id === 'string' && /^[a-z0-9]+$/.test(id) && id !== 'file' && id !== 'directory';
}

export function getRegistry(): FileTypeRegistry {
    return registry;
}

export function getPublicFileTypes(): Record<string, PublicFileTypeConfig> {
    return Object.fromEntries(
        Object.entries(registry).map(([id, config]) => [
            id,
            {
                metadataFields: config.metadataFields,
                label: config.label,
                icon: config.icon,
                editor: config.editor,
                exportFormats: config.export?.formats ?? [],
                defaultExportFormat: config.export?.defaultFormat ?? '',
            },
        ]),
    );
}
