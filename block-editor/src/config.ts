interface RuntimeConfig {
    FILE_API_URL: string;
    EXPLORER_URL: string;
    HOST_ORIGINS: string[];
    COLLABORATION_URL: string;
}

declare global {
    interface Window {
        KW3_CONFIG: RuntimeConfig;
    }
}

export const config = window.KW3_CONFIG;

function isNonEmptyString(value: unknown): value is string {
    return typeof value === 'string' && value.trim().length > 0;
}

if (
    !config ||
    !isNonEmptyString(config.FILE_API_URL) ||
    !isNonEmptyString(config.EXPLORER_URL) ||
    !isNonEmptyString(config.COLLABORATION_URL) ||
    !Array.isArray(config.HOST_ORIGINS) ||
    config.HOST_ORIGINS.length === 0 ||
    !config.HOST_ORIGINS.every(isNonEmptyString)
) {
    throw new Error('Invalid runtime configuration');
}