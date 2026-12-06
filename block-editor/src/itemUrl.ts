const ITEM_URL_PREFIX = 'kw3-item:';

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createItemUrl(id: string): string {
    if (!UUID_PATTERN.test(id)) {
        throw new Error('Invalid item ID');
    }

    return `${ITEM_URL_PREFIX}${id.toLowerCase()}`;
}

export function isItemUrl(url: string): boolean {
    return url.startsWith(ITEM_URL_PREFIX);
}

export function parseItemUrl(url: string): string | undefined {
    if (!isItemUrl(url)) {
        return undefined;
    }

    const id = url.slice(ITEM_URL_PREFIX.length);

    return UUID_PATTERN.test(id)
        ? id.toLowerCase()
        : undefined;
}