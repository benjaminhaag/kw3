interface RuntimeConfig {
    HOST_ORIGINS: string[];
    FILE_API_URL: string;
}

declare global {
    interface Window {
        KW3_CONFIG: RuntimeConfig;
    }
}

export const config = window.KW3_CONFIG;

if (!config || !Array.isArray(config.HOST_ORIGINS)) {
    throw new Error('Invalid runtime configuration');
}