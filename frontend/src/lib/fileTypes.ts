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
    id: string;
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
    id: '',
    label: 'File',
    editor: null,
    icon: File,
    exportFormats: [],
    defaultExportFormat: '',
};

export async function initializeFileTypes(): Promise<void> {
    const registry = await getFileTypes();

    fileTypes = await Promise.all(
      Object.entries(registry).map(async ([id, config]) => ({
        ...config,
        id,
        icon: await resolveIcon(config.icon),
      })),
    );
}

export function getFileType(id: string): FileType {
    return fileTypes.find(type => type.id === id) ?? defaultFileType;
}

export function getRegisteredFileTypes(): readonly FileType[] {
    return fileTypes.filter(type => type.id !== 'unknown');
}