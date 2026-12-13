import {
    useCallback,
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
    type KeyboardEvent,
    type PointerEvent,
    type ReactNode,
    type RefObject,
} from 'react';
import { LuPanelLeftClose, LuPanelLeftOpen } from 'react-icons/lu';
import { declareSidebar, hasHost, requestSidebarOverlay, useHostSidebarLayout } from '../hostSidebar';
import { clampWidth, SIDEBAR_DEFAULT_WIDTH, SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH } from './outlineLayout';
import type { OutlineItem } from './outlineModel';
import { activeKey, navigateTo } from './outlineNavigation';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyEditor = any;

// Local view preferences of this browser, shared by block and publication
// documents. Never part of a document.
const OPEN_KEY = 'kw3.outline.open';
const WIDTH_KEY = 'kw3.outline.width';
const KEY_STEP = 16;
/** Deeper rows keep this indentation; their numbers show the depth. */
const MAX_INDENT_DEPTH = 6;

function readOpen(): boolean {
    try {
        return window.localStorage.getItem(OPEN_KEY) !== 'false';
    } catch {
        return true;
    }
}

function readWidth(): number {
    try {
        const width = Number(window.localStorage.getItem(WIDTH_KEY));
        return width > 0 ? clampWidth(width) : SIDEBAR_DEFAULT_WIDTH;
    } catch {
        return SIDEBAR_DEFAULT_WIDTH;
    }
}

function store(key: string, value: string): void {
    try {
        window.localStorage.setItem(key, value);
    } catch {
        // Preferences are a convenience; the session keeps its state.
    }
}

// The host's ghost icon-sm button (frontend/src/components/ui/button.tsx) in
// em of the sidebar's 17 px base, the host's root font size.
const iconButton =
    'inline-flex size-[1.75em] shrink-0 items-center justify-center rounded-[min(calc(0.625em-2px),12px)] ' +
    'border border-transparent bg-clip-padding text-foreground outline-none transition-all select-none ' +
    'hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:hover:bg-muted/50 ' +
    'focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 [&_svg]:size-[1em] [&_svg]:shrink-0';

/** Root font size of the host: the sidebar's sizes are em of it, like the host's rem. */
const HOST_FONT_SIZE = 17;

/**
 * The read-only outline beside the editor: a rail when collapsed, a resizable
 * docked panel, or an overlay over the document. The host decides which and
 * how wide, with its own sidebars (README "Editor sidebars"); the outline owns
 * its content and its stored preferences. Without a host it is docked or a
 * rail by preference.
 */
export function OutlineSidebar({ editor, items }: { editor: AnyEditor; items: readonly OutlineItem[] }) {
    const [open, setOpenState] = useState(readOpen);
    const [width, setWidthState] = useState(readWidth);

    // Declared with its stored preferences; none once the outline is gone.
    useEffect(() => {
        declareSidebar({ side: 'left', open, width });
    }, [open, width]);
    useEffect(() => () => declareSidebar(null), []);

    const host = useHostSidebarLayout();
    // Until the host's first answer (and without a host): the preferences.
    const layout = host ?? {
        presentation: open ? 'docked' : 'rail',
        mode: 'docked',
        width,
        maxWidth: SIDEBAR_MAX_WIDTH,
    } as const;
    const presentation = layout.presentation;
    const overlayMode = layout.mode === 'overlay';

    // Whether the overlay was closed here (focus returns to the rail) or by the host.
    const closedHere = useRef(false);
    const setOpen = (value: boolean) => {
        setOpenState(value);
        store(OPEN_KEY, String(value));
    };
    const setWidth = (value: number) => {
        const next = clampWidth(value);
        setWidthState(next);
        store(WIDTH_KEY, String(next));
    };
    const show = () => {
        closedHere.current = false;
        // In overlay mode opening is temporary; otherwise it is the user's
        // preference, and the host may still need to show it as an overlay.
        if (!overlayMode) setOpen(true);
        if (hasHost) requestSidebarOverlay(true);
    };
    const hide = () => {
        if (presentation === 'overlay') {
            closedHere.current = true;
            requestSidebarOverlay(false);
        } else {
            setOpen(false);
        }
    };

    const railButton = useRef<HTMLButtonElement>(null);
    const panel = useRef<HTMLElement>(null);
    const wasOverlay = useRef(false);

    // Overlay focus: into the panel when it opens; back to the rail when it
    // closes here. A close requested by the host leaves focus where it went.
    useEffect(() => {
        if (presentation === 'overlay') {
            wasOverlay.current = true;
            panel.current?.querySelector<HTMLElement>('[data-sidebar-close]')?.focus();
        } else if (wasOverlay.current) {
            wasOverlay.current = false;
            const active = document.activeElement;
            if (closedHere.current && document.hasFocus() && (!active || active === document.body)) {
                railButton.current?.focus();
            }
        }
    }, [presentation]);

    // Navigation and the active row live here, so they survive the overlay closing.
    const navigation = useRef(0);
    const pinned = useRef<{ key: string; y: number } | null>(null);
    const itemsRef = useRef(items);
    useLayoutEffect(() => {
        itemsRef.current = items;
    }, [items]);
    useEffect(() => () => {
        navigation.current++;
    }, []);
    const [active, setActive] = useState<string | null>(null);

    const activate = useCallback((item: OutlineItem) => {
        const root: Element | null = editor.domElement ?? null;
        if (!root) return;
        const token = ++navigation.current;
        navigateTo(
            root,
            item.target,
            () => token === navigation.current && itemsRef.current.some(other => other.key === item.key),
            () => {
                // The target stays active until the reader scrolls.
                pinned.current = { key: item.key, y: window.scrollY };
                setActive(item.key);
                if (presentation === 'overlay') {
                    closedHere.current = true;
                    requestSidebarOverlay(false);
                }
            },
        );
    }, [editor, presentation]);

    const rail = (
        <aside
            id={presentation === 'overlay' ? undefined : 'outline-sidebar'}
            aria-label="Outline"
            className="sticky top-0 z-40 flex h-dvh w-[2.5em] shrink-0 flex-col items-center self-start border-r border-border kw-sidebar-surface pt-[0.5em]"
            style={{ fontSize: HOST_FONT_SIZE }}
        >
            <button
                ref={railButton}
                type="button"
                className={iconButton}
                aria-expanded={presentation === 'overlay'}
                aria-controls={presentation === 'overlay' ? 'outline-sidebar' : undefined}
                aria-label="Show outline"
                title="Show outline"
                onClick={show}
            >
                <LuPanelLeftOpen aria-hidden="true" />
            </button>
        </aside>
    );
    if (presentation === 'rail') return rail;

    const list = (
        <OutlineList
            editor={editor}
            items={items}
            active={active}
            setActive={setActive}
            pinned={pinned}
            onActivate={activate}
        />
    );
    const header = (
        <div className="flex h-[3em] shrink-0 items-center gap-[0.5em] border-b border-border px-[0.75em]">
            <h2 className="min-w-0 flex-1 truncate text-[0.875em] leading-[1.43] font-semibold">Outline</h2>
            <button
                type="button"
                className={iconButton}
                data-sidebar-close=""
                aria-expanded={true}
                aria-label="Hide outline"
                title="Hide outline"
                onClick={hide}
            >
                <LuPanelLeftClose aria-hidden="true" />
            </button>
        </div>
    );

    if (presentation === 'overlay') {
        return (
            <>
                {rail}
                <div
                    aria-hidden="true"
                    data-testid="outline-sidebar-backdrop"
                    className="fixed inset-0 z-30 bg-black/30"
                    onClick={hide}
                />
                <aside
                    ref={panel}
                    id="outline-sidebar"
                    aria-label="Outline"
                    className="fixed inset-y-0 left-0 z-40 flex flex-col border-r border-border kw-sidebar-surface text-foreground shadow-lg"
                    style={{ width: layout.width, fontSize: HOST_FONT_SIZE }}
                    onKeyDown={event => {
                        if (event.key === 'Escape' && !event.defaultPrevented) {
                            event.preventDefault();
                            hide();
                        }
                    }}
                >
                    {header}
                    {list}
                </aside>
            </>
        );
    }

    return (
        <Docked panel={panel} width={layout.width} maxWidth={layout.maxWidth} setWidth={setWidth}>
            {header}
            {list}
        </Docked>
    );
}

function Docked({ panel, width, maxWidth, setWidth, children }: {
    panel: RefObject<HTMLElement | null>;
    width: number;
    maxWidth: number;
    setWidth: (width: number) => void;
    children: ReactNode;
}) {
    const drag = useRef<{ startX: number; startWidth: number } | null>(null);

    function onPointerDown(event: PointerEvent<HTMLDivElement>) {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { startX: event.clientX, startWidth: width };
    }
    function onPointerMove(event: PointerEvent<HTMLDivElement>) {
        if (!drag.current) return;
        setWidth(Math.min(maxWidth, drag.current.startWidth + event.clientX - drag.current.startX));
    }
    function onPointerUp() {
        drag.current = null;
    }
    function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
        const step = event.shiftKey ? KEY_STEP * 4 : KEY_STEP;
        const next = event.key === 'ArrowRight' ? width + step
            : event.key === 'ArrowLeft' ? width - step
                : event.key === 'Home' ? SIDEBAR_MIN_WIDTH
                    : event.key === 'End' ? maxWidth : null;
        if (next === null) return;
        event.preventDefault();
        setWidth(Math.min(maxWidth, next));
    }

    return (
        <aside
            ref={panel}
            id="outline-sidebar"
            aria-label="Outline"
            className="sticky top-0 flex h-dvh shrink-0 flex-col self-start border-r border-border kw-sidebar-surface text-foreground"
            style={{ width, fontSize: HOST_FONT_SIZE }}
        >
            <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize outline sidebar"
                aria-controls="outline-sidebar"
                aria-valuemin={SIDEBAR_MIN_WIDTH}
                aria-valuemax={maxWidth}
                aria-valuenow={width}
                tabIndex={0}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
                onKeyDown={onKeyDown}
                className="absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize outline-none hover:bg-ring/30 focus-visible:bg-ring/50"
            />
            {children}
        </aside>
    );
}

function OutlineList({ editor, items, active, setActive, pinned, onActivate }: {
    editor: AnyEditor;
    items: readonly OutlineItem[];
    active: string | null;
    setActive: (key: string | null) => void;
    pinned: RefObject<{ key: string; y: number } | null>;
    onActivate: (item: OutlineItem) => void;
}) {
    const listRef = useRef<HTMLOListElement>(null);
    const [focused, setFocused] = useState<string | null>(null);

    // Active section from the visible document position; rAF-throttled.
    // Explicit navigation pins its target until the document scrolls again.
    useEffect(() => {
        let frame = 0;
        const update = () => {
            frame = 0;
            const root: Element | null = editor.domElement ?? null;
            if (!root) return;
            const pin = pinned.current;
            if (pin && Math.abs(window.scrollY - pin.y) < 2 && items.some(item => item.key === pin.key)) {
                setActive(pin.key);
                return;
            }
            pinned.current = null;
            setActive(activeKey(root, items));
        };
        const schedule = () => {
            frame ||= requestAnimationFrame(update);
        };
        schedule();
        window.addEventListener('scroll', schedule, { passive: true });
        window.addEventListener('resize', schedule);
        // Collapsing, expanding and loading change heights, not the scroll position.
        const root: Element | null = editor.domElement ?? null;
        const observer = root ? new ResizeObserver(schedule) : null;
        if (root) observer?.observe(root);
        return () => {
            if (frame) cancelAnimationFrame(frame);
            window.removeEventListener('scroll', schedule);
            window.removeEventListener('resize', schedule);
            observer?.disconnect();
        };
    }, [editor, items, pinned, setActive]);

    // Keep the active row in view by scrolling the list only, never the document.
    useEffect(() => {
        const list = listRef.current;
        const row = active ? list?.querySelector<HTMLElement>(`[data-outline-key="${CSS.escape(active)}"]`) : null;
        if (!list || !row) return;
        const top = row.offsetTop;
        const bottom = top + row.offsetHeight;
        if (top < list.scrollTop) list.scrollTop = top;
        else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
    }, [active]);

    if (!items.length) {
        return <p className="px-[0.75em] py-[1em] text-[0.875em] text-muted-foreground">No headings</p>;
    }

    // One tab stop; arrow keys move between rows.
    const tabStop = items.some(item => item.key === focused) ? focused
        : items.some(item => item.key === active) ? active : items[0].key;
    function onKeyDown(event: KeyboardEvent<HTMLOListElement>) {
        const rows = [...(listRef.current?.querySelectorAll<HTMLButtonElement>('[data-outline-key]') ?? [])];
        const index = rows.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === 'ArrowDown' ? index + 1
            : event.key === 'ArrowUp' ? index - 1
                : event.key === 'Home' ? 0
                    : event.key === 'End' ? rows.length - 1 : null;
        if (next === null || index < 0) return;
        event.preventDefault();
        rows[Math.max(0, Math.min(rows.length - 1, next))]?.focus();
    }

    return (
        <nav aria-label="Document outline" className="min-h-0 flex-1">
            <ol ref={listRef} className="relative h-full overflow-y-auto overflow-x-hidden py-[0.5em] text-[0.875em]" onKeyDown={onKeyDown}>
                {items.map(item => {
                    const label = item.number ? `${item.number} ${item.title}` : item.title;
                    return (
                        <li key={item.key}>
                            <button
                                type="button"
                                data-outline-key={item.key}
                                data-outline-depth={item.depth}
                                tabIndex={item.key === tabStop ? 0 : -1}
                                aria-current={item.key === active ? 'location' : undefined}
                                title={label}
                                className={
                                    'flex w-full min-w-0 items-baseline gap-1.5 py-1 pr-3 text-left outline-none ' +
                                    'hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 ' +
                                    'focus-visible:ring-inset aria-[current=location]:bg-muted aria-[current=location]:font-medium'
                                }
                                style={{ paddingLeft: 12 + (Math.min(item.depth, MAX_INDENT_DEPTH) - 1) * 12 }}
                                onFocus={() => setFocused(item.key)}
                                onClick={() => onActivate(item)}
                            >
                                {item.number && (
                                    <>
                                        <span className="shrink-0 text-muted-foreground tabular-nums">{item.number}</span>
                                        {/* Separates number and title in the accessible name. */}
                                        {' '}
                                    </>
                                )}
                                <span className={'min-w-0 truncate' + (item.untitled ? ' italic text-muted-foreground' : '')}>
                                    {item.title}
                                </span>
                            </button>
                        </li>
                    );
                })}
            </ol>
        </nav>
    );
}
