function requiredEnv(name: string): string {
    const value = process.env[name];

    if (!value || !value.trim()) {
        throw new Error(`Missing environment variable: ${name}`);
    }

    return value;
}

export const config = Object.freeze({
    DRAWIO_URL: requiredEnv('DRAWIO_URL'),
});