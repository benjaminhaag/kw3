// Finding, revealing and scrolling to outline targets in the rendered editor.
// Only presentation changes: collapsed ancestors open through their own toggle
// buttons (local view state), the document scrolls. Nothing touches the
// document, the selection or the caret.

import type { OutlineItem, OutlineTarget } from './outlineModel';

/** Height of the frame's sticky status bar (set by App), in px. */
export function chromeTop(): number {
    const value = getComputedStyle(document.documentElement).getPropertyValue('--kw-chrome-top');
    return Number.parseFloat(value) || 0;
}

/** A block of the edited document itself, not of an imported source. */
function documentBlock(root: Element, blockId: string): HTMLElement | null {
    for (const element of root.querySelectorAll<HTMLElement>(`.bn-block-outer[data-id="${CSS.escape(blockId)}"]`)) {
        if (!element.closest('.kw-import-body')) return element;
    }
    return null;
}

/** The import's own rendered source (not one of a nested block's). */
function importBody(container: HTMLElement): HTMLElement | null {
    for (const body of container.querySelectorAll<HTMLElement>('.kw-import-body')) {
        if (body.parentElement?.closest('.bn-block-outer') === container) return body;
    }
    return null;
}

function content(container: Element | null | undefined): HTMLElement | null {
    return container?.querySelector<HTMLElement>('.bn-block-content') ?? null;
}

/** The rendered heading of a target, or null while it is not rendered. */
export function resolveTarget(root: Element, target: OutlineTarget): HTMLElement | null {
    if ('blockId' in target) return content(documentBlock(root, target.blockId));
    const container = documentBlock(root, target.importId);
    const body = container && importBody(container);
    if (!body) return null;
    if (target.sourceBlockId) {
        return content(body.querySelector(`.bn-block-outer[data-id="${CSS.escape(target.sourceBlockId)}"]`));
    }
    // Headings without ID: the numbered headings of this import, in order.
    const number = body.querySelectorAll('.kw-heading-number')[target.index];
    return number?.closest<HTMLElement>('.bn-block-content') ?? null;
}

function toggleButton(frame: Element | null): HTMLButtonElement | null {
    return frame?.querySelector<HTMLButtonElement>(':scope > .bn-toggle-button') ?? null;
}

/** Opens every collapsed toggle that hides the element. True if any opened. */
function expandAncestors(element: Element, root: Element): boolean {
    let opened = false;
    for (let node = element.parentElement; node && node !== root; node = node.parentElement) {
        if (!node.classList.contains('bn-toggle-slot')) continue;
        const button = toggleButton(node.parentElement);
        if (button?.getAttribute('aria-expanded') === 'false') {
            button.click();
            opened = true;
        }
    }
    return opened;
}

/** Opens a block's own toggle (an import whose source is only rendered while open). */
function expandBlock(container: HTMLElement): boolean {
    for (const frame of container.querySelectorAll('.bn-toggle-frame')) {
        if (frame.closest('.bn-block-outer') !== container) continue;
        const button = toggleButton(frame);
        if (button?.getAttribute('aria-expanded') === 'false') {
            button.click();
            return true;
        }
        return false;
    }
    return false;
}

function visible(element: Element): boolean {
    return element.checkVisibility();
}

export function scrollToElement(element: Element): void {
    const top = element.getBoundingClientRect().top + window.scrollY - chromeTop() - 8;
    window.scrollTo({ top: Math.max(0, top), behavior: 'instant' });
}

const NAVIGATION_TIMEOUT = 3000;

/**
 * Reveals and scrolls to a target once it is rendered. `current` is checked
 * before every step: a newer navigation, a removed target or an unmount
 * cancels it. Gives up quietly if the target does not appear (e.g. a source
 * that stays unavailable).
 */
export function navigateTo(
    root: Element,
    target: OutlineTarget,
    current: () => boolean,
    done: () => void,
): void {
    const deadline = performance.now() + NAVIGATION_TIMEOUT;
    const step = () => {
        if (!current() || performance.now() > deadline) return;
        const element = resolveTarget(root, target);
        if (!element) {
            // A source heading of a collapsed import: open the import first.
            const container = 'importId' in target ? documentBlock(root, target.importId) : null;
            if (container) {
                expandAncestors(container, root);
                expandBlock(container);
            }
            requestAnimationFrame(step);
            return;
        }
        if (expandAncestors(element, root) || !visible(element)) {
            requestAnimationFrame(step);
            return;
        }
        scrollToElement(element);
        done();
    };
    step();
}

/** Distance below the status bar at which a heading becomes the active one. */
export const ACTIVE_OFFSET = 24;

/**
 * The active row: the last visible heading whose top is at or above the top
 * of the document view (below the status bar) plus ACTIVE_OFFSET; before the
 * first heading, the first visible one. Hidden (collapsed) headings are skipped.
 */
export function activeKey(root: Element, items: readonly OutlineItem[]): string | null {
    const threshold = chromeTop() + ACTIVE_OFFSET;
    let first: string | null = null;
    let active: string | null = null;
    for (const item of items) {
        const element = resolveTarget(root, item.target);
        if (!element || !visible(element)) continue;
        first ??= item.key;
        if (element.getBoundingClientRect().top > threshold) break;
        active = item.key;
    }
    return active ?? first;
}
