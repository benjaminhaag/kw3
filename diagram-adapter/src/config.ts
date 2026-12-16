interface RuntimeConfig {
    FILE_API_URL: string;
    DIAGRAM_EDITOR_URL: string;
    HOST_ORIGINS: string[];
}

declare global {
    interface Window {
        KW3_CONFIG: RuntimeConfig;
    }
}

function isNonEmptyString(value: unknown): value is string {
    return typeof value === 'string' && value.trim().length > 0;
}

export const config = window.KW3_CONFIG;

if (
    !config ||
    !isNonEmptyString(config.FILE_API_URL) ||
    !isNonEmptyString(config.DIAGRAM_EDITOR_URL) ||
    !Array.isArray(config.HOST_ORIGINS) ||
    config.HOST_ORIGINS.length === 0 ||
    !config.HOST_ORIGINS.every(isNonEmptyString)
) {
    throw new Error('Invalid runtime configuration');
}