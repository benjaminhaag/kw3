import {
    File,
    type LucideIcon,
} from 'lucide-react';

import dynamicIconImports from 'lucide-react/dynamicIconImports';

import {
    getFileTypes,
    type PublicFileTypeConfig,
} from '@/api/fileApi';

export interface FileType extends Omit<PublicFileTypeConfig, 'icon'> {
    extension: string;
    icon: LucideIcon;
}

async function resolveIcon(name: string): Promise<LucideIcon> {
    if (!Object.hasOwn(dynamicIconImports, name)) {
        console.warn(`Unknown file type icon: ${name}`);
        return File;
    }

    const loadIcon = dynamicIconImports[
        name as keyof typeof dynamicIconImports
    ];

    const module = await loadIcon();

    return module.default;
}

let fileTypes: FileType[] = [];

const defaultFileType: FileType = {
    extension: '',
    label: 'File',
    editor: null,
    icon: File,
    hideExtension: false,
    exportFormats: [],
    defaultExportFormat: '',
};

export async function initializeFileTypes(): Promise<void> {
    const registry = await getFileTypes();

    fileTypes = await Promise.all(
      Object.entries(registry).map(async ([extension, config]) => ({
        ...config,
        extension: `.${extension}`,
        icon: await resolveIcon(config.icon),
      })),
    );
}

export function getFileType(name: string): FileType {
    return fileTypes.find(type =>
        name.toLowerCase().endsWith(type.extension)
    ) ?? defaultFileType;
}

export function getDisplayName(name: string): string {
    const type = getFileType(name);

    return type.hideExtension
        ? name.slice(0, -type.extension.length)
        : name;
}

export function getRegisteredFileTypes(): readonly FileType[] {
    return fileTypes;
}