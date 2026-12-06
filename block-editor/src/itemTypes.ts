import type {
    FileTypeRegistry,
    PublicFileTypeConfig,
} from './fileApi';

export const SUPPORTED_IMAGE_FORMATS: readonly string[] = [
    'svg',
];

export function getFileType(
    filename: string,
    registry: FileTypeRegistry,
): PublicFileTypeConfig | undefined {
    const index = filename.lastIndexOf('.');

    if (index <= 0) {
        return undefined;
    }

    const extension = filename.slice(index + 1).toLowerCase();

    return Object.hasOwn(registry, extension)
        ? registry[extension]
        : undefined;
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