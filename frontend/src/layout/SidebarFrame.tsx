import { useEffect, useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen } from 'lucide-react';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import { useSidebarLayout } from './context';
import { SIDEBAR_MIN_WIDTH, type Side } from './sidebarLayout';

const KEY_STEP = 16;

export interface SidebarFrameProps {
    id: string;
    side: Side;
    /** Accessible name of the sidebar, e.g. "Properties". */
    label: string;
    /** Lowercase noun for the controls, e.g. "properties". */
    noun: string;
    open: boolean;
    setOpen: (open: boolean) => void;
    width: number;
    setWidth: (width: number) => void;
    /** Marks the collapsed rail (e.g. unsaved changes) with a dot and this name suffix. */
    railNotice?: string | null;
    children: ReactNode;
}

/**
 * The shared shell of a host sidebar: a rail when collapsed, a resizable docked
 * panel, or (when space is short) an overlay over the content. The content is
 * only rendered while visible; state that must survive belongs in a provider.
 */
export function SidebarFrame(props: SidebarFrameProps) {
    const { id, side, label, noun, railNotice, children } = props;
    const sidebar = useSidebarLayout(props);
    const left = side === 'left';
    const drag = useRef<{ startX: number; startWidth: number } | null>(null);
    const railButton = useRef<HTMLButtonElement>(null);
    const panel = useRef<HTMLElement>(null);
    const wasOverlay = useRef(false);
    const overlay = sidebar.presentation === 'overlay';

    // Overlay focus: move into the panel when it opens, back to the rail when it closes.
    useEffect(() => {
        if (overlay) {
            wasOverlay.current = true;
            panel.current?.querySelector<HTMLElement>('[data-sidebar-close]')?.focus();
        } else if (wasOverlay.current) {
            wasOverlay.current = false;
            // Unless focus moved on purpose (e.g. to the other sidebar's rail).
            if (!document.activeElement || document.activeElement === document.body) {
                railButton.current?.focus();
            }
        }
    }, [overlay]);

    const OpenIcon = left ? PanelLeftOpen : PanelRightOpen;
    const CloseIcon = left ? PanelLeftClose : PanelRightClose;
    const border = left ? 'border-r' : 'border-l';

    const rail = (
        <aside
            id={overlay ? undefined : id}
            aria-label={label}
            className={cn(
                'flex h-full w-10 shrink-0 flex-col items-center bg-background pt-2', border,
                // Above the backdrop, so the other sidebar can be opened directly.
                sidebar.overlayMode && 'relative z-40',
            )}
        >
            <Button
                ref={railButton}
                variant="ghost"
                size="icon-sm"
                className="relative"
                aria-expanded={overlay}
                aria-controls={overlay ? id : undefined}
                aria-label={railNotice ? `Show ${noun} (${railNotice})` : `Show ${noun}`}
                title={`Show ${noun}`}
                onClick={sidebar.open}
            >
                <OpenIcon />
                {railNotice && (
                    <span aria-hidden="true" className="absolute top-0.5 right-0.5 size-2 rounded-full bg-amber-500" />
                )}
            </Button>
        </aside>
    );
    if (sidebar.presentation === 'rail') return rail;

    const shown = sidebar.width;
    const max = sidebar.maxWidth;
    // Dragging towards the content widens the sidebar.
    const direction = left ? 1 : -1;
    function onPointerDown(event: PointerEvent<HTMLDivElement>) {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { startX: event.clientX, startWidth: shown };
        // Iframes would otherwise swallow the pointer while resizing.
        document.body.classList.add('kw3-resizing');
    }
    function onPointerMove(event: PointerEvent<HTMLDivElement>) {
        if (!drag.current) return;
        props.setWidth(Math.min(max, drag.current.startWidth + direction * (event.clientX - drag.current.startX)));
    }
    function onPointerUp() {
        drag.current = null;
        document.body.classList.remove('kw3-resizing');
    }
    function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
        const step = event.shiftKey ? KEY_STEP * 4 : KEY_STEP;
        const grow = left ? 'ArrowRight' : 'ArrowLeft';
        const shrink = left ? 'ArrowLeft' : 'ArrowRight';
        const next = event.key === grow ? shown + step
            : event.key === shrink ? shown - step
                : event.key === 'Home' ? SIDEBAR_MIN_WIDTH
                    : event.key === 'End' ? max : null;
        if (next === null) return;
        event.preventDefault();
        props.setWidth(Math.min(max, next));
    }

    const header = (
        <div className={`flex h-12 shrink-0 items-center gap-2 border-b px-3 ${side === "right" && "flex-row-reverse"}`}>
            <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-center">{label}</h2>
            <Button
                variant="ghost"
                size="icon-sm"
                data-sidebar-close=""
                aria-expanded={true}
                aria-label={`Hide ${noun}`}
                title={`Hide ${noun}`}
                onClick={sidebar.close}
            >
                <CloseIcon />
            </Button>
        </div>
    );

    if (overlay) {
        return (
            <>
                {rail}
                <div
                    aria-hidden="true"
                    data-testid={`${id}-backdrop`}
                    className="absolute inset-0 z-30 bg-black/30"
                    onClick={sidebar.close}
                />
                <aside
                    ref={panel}
                    id={id}
                    aria-label={label}
                    style={{ width: shown }}
                    className={cn(
                        'absolute inset-y-0 z-40 flex flex-col bg-background shadow-lg', border,
                        left ? 'left-0' : 'right-0',
                    )}
                    onKeyDown={event => {
                        if (event.key === 'Escape' && !event.defaultPrevented) {
                            event.preventDefault();
                            sidebar.close();
                        }
                    }}
                >
                    {header}
                    {children}
                </aside>
            </>
        );
    }

    return (
        <aside
            ref={panel}
            id={id}
            aria-label={label}
            style={{ width: shown }}
            className={cn('relative flex h-full shrink-0 flex-col bg-background', border)}
        >
            <div
                role="separator"
                aria-orientation="vertical"
                aria-label={`Resize ${noun} sidebar`}
                aria-controls={id}
                aria-valuemin={SIDEBAR_MIN_WIDTH}
                aria-valuemax={max}
                aria-valuenow={shown}
                tabIndex={0}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
                onKeyDown={onKeyDown}
                className={cn(
                    'absolute inset-y-0 z-10 w-2 cursor-col-resize outline-none hover:bg-ring/30 focus-visible:bg-ring/50',
                    left ? '-right-1' : '-left-1',
                )}
            />
            {header}
            {children}
        </aside>
    );
}
