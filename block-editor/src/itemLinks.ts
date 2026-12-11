import { parseItemUrl } from './itemUrl';

export type OpenItem = (id: string, newTab: boolean) => void;

interface ClickModifiers {
    button: number;
    shiftKey: boolean;
    ctrlKey: boolean;
    metaKey: boolean;
}

// Shift-, Ctrl/Cmd- and middle-click open the linked item in a new tab.
export function wantsNewTab(event: ClickModifiers): boolean {
    return event.button === 1 || event.shiftKey || event.ctrlKey || event.metaKey;
}

function linkAt(target: EventTarget | null, selector: string): HTMLAnchorElement | null {
    return target instanceof Element ? target.closest<HTMLAnchorElement>(selector) : null;
}

// BlockNote calls this instead of its own window.open(href) when a link in
// editable content is clicked. kw3-item: URLs have to go through the host.
export function handleEditorLinkClick(event: MouseEvent, openItem: OpenItem): boolean {
    const anchor = linkAt(event.target, 'a[data-inline-content-type="link"]');
    const href = anchor?.getAttribute('href');
    if (!anchor || !href) return false;

    const id = parseItemUrl(href);
    if (id) {
        openItem(id, wantsNewTab(event));
    } else {
        window.open(anchor.href, '_blank', 'noopener');
    }
    return true;
}

// The browser itself would follow kw3-item: links (read-only content,
// middle-click) to about:blank. Stop that and open the item instead, except
// for left clicks in editable content, which handleEditorLinkClick handles.
export function captureItemLinks(openItem: OpenItem): () => void {
    function handle(event: MouseEvent): void {
        if (event.button > 1) return;
        const anchor = linkAt(event.target, 'a[href]');
        const id = anchor && parseItemUrl(anchor.getAttribute('href') ?? '');
        if (!anchor || !id) return;

        event.preventDefault();
        if (event.type === 'auxclick' || !anchor.isContentEditable) {
            openItem(id, wantsNewTab(event));
        }
    }

    const listeners = new AbortController();
    const options = { capture: true, signal: listeners.signal };
    document.addEventListener('click', handle, options);
    document.addEventListener('auxclick', handle, options);
    return () => listeners.abort();
}
