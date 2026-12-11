interface RuntimeConfig {
    HOST_ORIGINS: string[];
    FILE_API_URL: string;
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
    !Array.isArray(config.HOST_ORIGINS) ||
    config.HOST_ORIGINS.length === 0 ||
    !config.HOST_ORIGINS.every(isNonEmptyString) ||
    !isNonEmptyString(config.FILE_API_URL)
) {
    throw new Error('Invalid runtime configuration');
}