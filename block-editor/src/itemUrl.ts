const ITEM_URL_PREFIX = 'kw3-item:';

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Keep BlockNote's built-in URI policy when adding the item scheme.
const STANDARD_LINK = /^(?:(?:https?|ftps?|mailto|tel|callto|sms|cid|xmpp):|[^a-z]|[a-z0-9+.-]+(?:[^a-z+.\-:]|$))/i;
// Strip control characters and whitespace before validating URI schemes.
// oxlint-disable-next-line no-control-regex
const LINK_WHITESPACE = /[\u0000-\u0020\u00a0\u1680\u180e\u2000-\u2029\u205f\u3000]/g;

export function isValidEditorLink(href: string): boolean {
    const url = href.replace(LINK_WHITESPACE, '');
    if (url.toLowerCase().startsWith(ITEM_URL_PREFIX)) {
        return Boolean(parseItemUrl(href));
    }

    return !url || STANDARD_LINK.test(url);
}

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
