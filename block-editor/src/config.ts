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

if (
    !config ||
    typeof config.FILE_API_URL !== 'string' ||
    !config.FILE_API_URL.trim()
) {
    throw new Error('Invalid runtime configuration');
}