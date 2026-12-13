import { validateFields, type MetadataField } from './metadataModel.ts';
import { config } from './config.ts';

export interface FileExportConfig {
    providerUrl: string;
    formats: readonly string[];
    defaultFormat: string;
}

export interface FileTypeConfig {
    template?: string;
    metadataFields?: readonly MetadataField[];
    label: string;
    icon: string;
    editor: string | null;
    // Content is owned by a collaboration room: content writes must carry the
    // room's document generation, and renames cannot change this type.
    collaborative?: boolean;
    export?: FileExportConfig;
}

export interface PublicFileTypeConfig {
    metadataFields?: readonly MetadataField[];
    label: string;
    icon: string;
    editor: string | null;
    exportFormats: readonly string[];
    defaultExportFormat: string;
}

const definitions = {
    unknown: { label: 'Unknown', icon: 'file', editor: null },
    'drawio': {
        template: 'initial.drawio',
        label: 'Diagram',
        icon: 'diagram-flow-horizontal',
        editor: config.DRAWIO_EDITOR_URL,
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
    },
    'block': {
        template: 'initial.block',
        label: 'Block',
        icon: 'file-text',
        editor: config.BLOCK_EDITOR_URL,
        collaborative: true,
    },
    // Publications reuse the block editor service and its collaboration
    // backend.
    'publication': {
        template: 'initial.publication',
        metadataFields: [{
            key: 'layout', type: 'select', label: 'Layout', required: true, default: 'article',
            options: [
                { value: 'article', label: 'Article' },
                { value: 'blog', label: 'Blog' },
                { value: 'report', label: 'Report' },
                { value: 'book', label: 'Book' },
            ],
        }],
        label: 'Publication',
        icon: 'library',
        editor: config.BLOCK_EDITOR_URL,
        collaborative: true,
    },
} satisfies Record<string, FileTypeConfig>;

export type FileTypeId = keyof typeof definitions;
const registry: Readonly<Record<string, FileTypeConfig>> = definitions;

function validateRegistry(): void {
    for (const [id, config] of Object.entries(registry)) {
        if (id === 'directory' || id === 'file' || !/^[a-z0-9]+$/.test(id)) {
            throw new Error(`Invalid file id: ${id}`);
        }

        const fields = config.metadataFields ?? [];
        validateFields(fields);
        if (fields.some(field => field.required && field.default === undefined)) {
            throw new Error('Required fields need defaults for creation: ' + id);
        }
        if (!config.export) {
            continue;
        }

        const { providerUrl, formats, defaultFormat } = config.export;

        const url = new URL(providerUrl);

        if (url.protocol !== 'http:' && url.protocol !== 'https:') {
            throw new Error(`Invalid export provider URL for ${id}`);
        }

        if (formats.length === 0) {
            throw new Error(`Missing export formats for ${id}`);
        }

        if (!formats.includes(defaultFormat)) {
            throw new Error(`Invalid default export format for ${id}`);
        }
    }
}

validateRegistry();

export function getFileType(id: string): FileTypeConfig | undefined {
    return typeof id === 'string' && Object.hasOwn(registry, id) ? registry[id] : undefined;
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