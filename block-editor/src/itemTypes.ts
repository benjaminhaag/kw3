import type {
    FileTypeRegistry,
    PublicFileTypeConfig,
} from './fileApi';

export const SUPPORTED_IMAGE_FORMATS: readonly string[] = [
    'svg',
];

export function getFileType(
    id: string,
    registry: FileTypeRegistry,
): PublicFileTypeConfig | undefined {
    return Object.hasOwn(registry, id) ? registry[id] : undefined;
}

export function getImageExportFormat(
    fileType: PublicFileTypeConfig,
): string | undefined {
    return SUPPORTED_IMAGE_FORMATS.find(
        format => fileType.exportFormats.includes(format),
    );
}

export function isImportableItemType(
    fileType: PublicFileTypeConfig,
): boolean {
    return getImageExportFormat(fileType) !== undefined;
}