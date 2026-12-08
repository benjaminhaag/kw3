import { extname } from 'node:path';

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
        editor: 'http://localhost:8000/services/drawio-adapter/',
        hideExtension: true,
        export: {
            providerUrl: 'http://drawio-export:3000',
            formats: ['svg'],
            defaultFormat: 'svg',
        },
    },
    'block': {
        template: 'initial.block',
        label: 'Block',
        icon: 'file-text',
        editor: 'http://localhost:8000/services/block-editor/',
        hideExtension: true,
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