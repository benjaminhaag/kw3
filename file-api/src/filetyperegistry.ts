import { extname } from 'node:path';
import { config } from './config.ts';

export interface FileExportConfig {
    providerUrl: string;
    formats: readonly string[];
    defaultFormat: string;
}

export interface FileTypeConfig {
    template: string;
    label: string;
    icon: string;
    editor: string | null;
    hideExtension: boolean;
    // Content is owned by a collaboration room: content writes must carry the
    // room's document generation, and renames cannot change this type.
    collaborative?: boolean;
    export?: FileExportConfig;
}

export interface PublicFileTypeConfig {
    label: string;
    icon: string;
    editor: string | null;
    hideExtension: boolean;
    exportFormats: readonly string[];
    defaultExportFormat: string;
}

const registry: Readonly<Record<string, FileTypeConfig>> = {
    'drawio': {
        template: 'initial.drawio',
        label: 'Diagram',
        icon: 'diagram-flow-horizontal',
        editor: config.DRAWIO_EDITOR_URL,
        hideExtension: true,
        export: {
            providerUrl: config.DRAWIO_EXPORT_URL,
            formats: ['svg'],
            defaultFormat: 'svg',
        },
    },
    'cite': {
        template: 'initial.cite',
        label: 'Source',
        icon: 'book-open',
        editor: config.SOURCE_EDITOR_URL,
        hideExtension: true,
    },
    'block': {
        template: 'initial.block',
        label: 'Block',
        icon: 'file-text',
        editor: config.BLOCK_EDITOR_URL,
        hideExtension: true,
        collaborative: true,
    },
    // Publications reuse the block editor service and its collaboration
    // backend. The editor selects its publication mode from the extension.
    'publication': {
        template: 'initial.publication',
        label: 'Publication',
        icon: 'library',
        editor: config.BLOCK_EDITOR_URL,
        hideExtension: true,
        collaborative: true,
    },
};

function validateRegistry(): void {
    for (const [extension, config] of Object.entries(registry)) {
        if (!/^[a-z0-9]+$/.test(extension)) {
            throw new Error(`Invalid file extension: ${extension}`);
        }

        if (!config.export) {
            continue;
        }

        const { providerUrl, formats, defaultFormat } = config.export;

        const url = new URL(providerUrl);

        if (url.protocol !== 'http:' && url.protocol !== 'https:') {
            throw new Error(`Invalid export provider URL for ${extension}`);
        }

        if (formats.length === 0) {
            throw new Error(`Missing export formats for ${extension}`);
        }

        if (!formats.includes(defaultFormat)) {
            throw new Error(`Invalid default export format for ${extension}`);
        }
    }
}

validateRegistry();

export function getFileType(
    filename: string,
): FileTypeConfig | undefined {
    const extension = extname(filename).slice(1).toLowerCase();

    return Object.hasOwn(registry, extension)
        ? registry[extension]
        : undefined;
}

// A rename or copy must not turn a file into or out of a collaborative type:
// the editor and its room interpret the content by type. Other renames,
// including extension changes between non-collaborative types, stay allowed.
export function changesCollaborativeType(
    previousName: string,
    nextName: string,
): boolean {
    const previous = getFileType(previousName);
    const next = getFileType(nextName);

    return previous !== next &&
        (previous?.collaborative === true || next?.collaborative === true);
}

export function getTemplateFilename(
    template: string,
): string | undefined {
    return Object.hasOwn(registry, template)
        ? registry[template].template
        : undefined;
}

export function getPublicFileTypes(): Record<string, PublicFileTypeConfig> {
    return Object.fromEntries(
        Object.entries(registry).map(([extension, config]) => [
            extension,
            {
                label: config.label,
                icon: config.icon,
                editor: config.editor,
                hideExtension: config.hideExtension,
                exportFormats: config.export?.formats ?? [],
                defaultExportFormat: config.export?.defaultFormat ?? '',
            },
        ]),
    );
}