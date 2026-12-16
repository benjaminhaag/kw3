import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import { ensureServiceHealth, useServiceHealth } from '@/health/serviceHealth';
import { SidebarFrame } from '@/layout/SidebarFrame';
import { clampWidth, SIDEBAR_DEFAULT_WIDTH, SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH } from '@/layout/sidebarLayout';
import { workspaceView, type BuildView, type ServiceNode, type StatusView, type Tone } from './workspaceModel';

export const WORKSPACE_SIDEBAR_ID = 'workspace-sidebar';
const OPEN_KEY = 'kw3.workspaceSidebar.open';
const WIDTH_KEY = 'kw3.workspaceSidebar.width';
const wrap = '[overflow-wrap:anywhere]';

function readPreference(key: string): string | null {
    try {
        return window.localStorage.getItem(key);
    } catch {
        return null;
    }
}

function writePreference(key: string, value: string) {
    try {
        window.localStorage.setItem(key, value);
    } catch {
        // Preferences are best effort.
    }
}

/** Stored separately from the properties sidebar; visible on first use. */
function useWorkspacePreferences() {
    const [open, setOpenState] = useState(() => readPreference(OPEN_KEY) !== 'false');
    const [width, setWidthState] = useState(() => {
        const stored = Number(readPreference(WIDTH_KEY));
        return Number.isFinite(stored) && stored >= SIDEBAR_MIN_WIDTH && stored <= SIDEBAR_MAX_WIDTH
            ? stored
            : SIDEBAR_DEFAULT_WIDTH;
    });
    const setOpen = useCallback((value: boolean) => {
        setOpenState(value);
        writePreference(OPEN_KEY, String(value));
    }, []);
    const setWidth = useCallback((value: number) => {
        const next = clampWidth(value);
        setWidthState(next);
        writePreference(WIDTH_KEY, String(next));
    }, []);
    return { open, setOpen, width, setWidth };
}

export function WorkspaceSidebar() {
    const preferences = useWorkspacePreferences();
    return (
        <SidebarFrame
            id={WORKSPACE_SIDEBAR_ID}
            side="left"
            label="Workspace"
            noun="workspace"
            {...preferences}
        >
            <WorkspaceContent />
        </SidebarFrame>
    );
}

const TONE_CLASS: Record<Tone, string> = {
    ok: 'bg-emerald-500',
    warning: 'bg-amber-500',
    error: 'bg-red-500',
    neutral: 'bg-muted-foreground/50',
};

function Status({ status, className }: { status: StatusView; className?: string }) {
    return (
        <span className={cn('inline-flex min-w-0 items-center gap-1.5', className)} title={status.detail}>
            <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', TONE_CLASS[status.tone])} />
            <span className={cn('text-xs', wrap)}>{status.text}</span>
        </span>
    );
}

const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function formatTime(value: string | null): string | null {
    if (!value) return null;
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? time.format(date) : null;
}

function formatDate(value: string | null): string | null {
    if (!value) return null;
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? dateTime.format(date) : null;
}

function BuildLines({ build }: { build: BuildView }) {
    const built = formatDate(build.builtAt);
    return (
        <>
            {build.revision && (
                <>
                    <dt className="text-muted-foreground">Revision</dt>
                    <dd className="font-mono" title={build.revision}>{build.revision.slice(0, 12)}</dd>
                </>
            )}
            {built && (
                <>
                    <dt className="text-muted-foreground">Built</dt>
                    <dd>{built}</dd>
                </>
            )}
            {build.upstream.map(([name, version]) => (
                <div key={name} className="contents">
                    <dt className="text-muted-foreground">{name}</dt>
                    <dd className={wrap}>{version} <span className="text-muted-foreground">(upstream)</span></dd>
                </div>
            ))}
        </>
    );
}

function versionText(build: BuildView | null): string {
    if (!build?.version) return 'Version unavailable';
    return build.development ? 'Development build' : build.version;
}

function WorkspaceContent() {
    const { snapshot, refreshing, failed, refresh } = useServiceHealth();
    // First visible entry requests discovery once; later visits reuse the snapshot.
    useEffect(() => ensureServiceHealth(), []);
    const view = useMemo(() => snapshot ? workspaceView(snapshot) : null, [snapshot]);
    const finished = formatTime(view?.finishedAt ?? null);
    const revision = view?.host?.revision;
    const exactRevision = revision && /^[0-9a-f]{7,40}$/.test(revision);
    const sourceUrl = 'https://github.com/benjaminhaag/kw3' +
        (exactRevision ? `/tree/${revision}` : '');

    return (
        <>
            <div className="min-h-0 flex-1 space-y-4 overflow-x-hidden overflow-y-auto p-3 text-sm" aria-busy={refreshing}>
                <section aria-labelledby="workspace-heading" className="space-y-2">
                    <h3 id="workspace-heading" className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                        Workspace
                    </h3>
                    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
                        <dt className="text-muted-foreground">System</dt>
                        <dd>kw3 Workspace</dd>
                        <dt className="text-muted-foreground">Release</dt>
                        <dd className={wrap}>
                            {!view ? (refreshing ? 'Loading…' : 'Unavailable') : versionText(view.host)}
                        </dd>
                        {view?.host && <BuildLines build={view.host} />}
                        <dt className="text-muted-foreground">Source code</dt>
                        <dd>
                            <a href={sourceUrl} className="underline" target="_blank" rel="noreferrer">
                                {exactRevision ? 'Deployed revision' : 'Project repository'}
                            </a>
                        </dd>
                        <dt className="text-muted-foreground">Address</dt>
                        <dd className={wrap}>{window.location.host || 'Unavailable'}</dd>
                    </dl>
                    {view?.versionMismatch && (
                        <p className="text-xs text-muted-foreground">
                            Services report different releases ({view.versions.join(', ')}).
                        </p>
                    )}
                </section>

                <section aria-labelledby="services-heading" className="space-y-2">
                    <h3 id="services-heading" className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                        Services
                    </h3>
                    {!view && refreshing && <p className="text-xs text-muted-foreground">Checking services…</p>}
                    {!view && !refreshing && (
                        <p className="text-xs text-muted-foreground">{failed ? 'Service information is unavailable.' : 'Not checked yet.'}</p>
                    )}
                    {view && view.services.length === 0 && (
                        <p className="text-xs text-muted-foreground">No services were discovered.</p>
                    )}
                    {view && view.services.length > 0 && (
                        <ul aria-label="Services" className="space-y-1">
                            {view.services.map(service => <ServiceRow key={service.key} service={service} />)}
                        </ul>
                    )}
                    {view?.editorsUnavailable && (
                        <p className="text-xs text-muted-foreground">The file type registry was unavailable; editors may be missing.</p>
                    )}
                    {view?.truncated && (
                        <p className="text-xs text-muted-foreground">Discovery stopped at its limits; further services are not shown.</p>
                    )}
                </section>

                {view && (
                    <section aria-labelledby="external-heading" className="space-y-2">
                        <h3 id="external-heading" className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                            External
                        </h3>
                        <ul aria-label="External dependencies" className="space-y-1">
                            <li className="flex items-center justify-between gap-2">
                                <span className="min-w-0 truncate">Identity provider</span>
                                <Status status={view.identityProvider} className="shrink-0" />
                            </li>
                        </ul>
                    </section>
                )}
            </div>
            <div className="flex shrink-0 items-center gap-2 border-t p-3">
                <p role="status" aria-live="polite" className={cn('min-w-0 flex-1 text-xs text-muted-foreground', wrap)}>
                    {refreshing
                        ? view ? `Refreshing… showing results from ${finished}` : 'Checking…'
                        : failed
                            ? view ? `Refresh failed; showing results from ${finished}` : 'Check failed'
                            : view ? `Checked ${finished}` : 'Not checked yet'}
                </p>
                <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Refresh service status"
                    title="Refresh service status"
                    disabled={refreshing}
                    onClick={() => void refresh().catch(() => undefined)}
                >
                    <RefreshCw className={cn(refreshing && 'animate-spin')} />
                </Button>
            </div>
        </>
    );
}

function ServiceRow({ service }: { service: ServiceNode }) {
    const checked = formatTime(service.checkedAt);
    return (
        <li className="min-w-0">
            <details className="group rounded-md">
                <summary
                    className="flex cursor-pointer list-none items-center gap-2 rounded-md px-1 py-0.5 hover:bg-muted [&::-webkit-details-marker]:hidden"
                    aria-label={`${service.name}: ${service.status.text}${service.build?.version ? `, ${versionText(service.build)}` : ''}`}
                >
                    <span className="min-w-0 flex-1">
                        <span className={cn('block truncate', wrap)}>{service.name}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                            {service.build ? versionText(service.build) : 'Version unavailable'}
                            {service.versionDiffers && ' · differs'}
                        </span>
                    </span>
                    <Status status={service.status} className="shrink-0" />
                </summary>
                <div className="space-y-1.5 py-1 pr-1 pl-3 text-xs">
                    {service.status.detail && <p className="text-muted-foreground">{service.status.detail}</p>}
                    {service.roles.map(role => <p key={role} className="text-muted-foreground">{role}</p>)}
                    {service.build && (
                        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5">
                            <BuildLines build={service.build} />
                            {checked && (
                                <>
                                    <dt className="text-muted-foreground">Reported</dt>
                                    <dd>{checked}</dd>
                                </>
                            )}
                        </dl>
                    )}
                    {service.dependencies.length > 0 && (
                        <ul aria-label={`${service.name} dependencies`} className="space-y-0.5">
                            {service.dependencies.map(dependency => (
                                <li key={dependency.name} className="flex items-center justify-between gap-2">
                                    <span className={cn('min-w-0', wrap)}>
                                        {dependency.name}
                                        {!dependency.required && <span className="text-muted-foreground"> (optional)</span>}
                                    </span>
                                    <Status status={dependency.status} className="shrink-0" />
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            </details>
            {service.children.length > 0 && (
                <ul aria-label={`Related to ${service.name}`} className="mt-1 space-y-1 border-l pl-2 ml-2">
                    {service.children.map(child => <ServiceRow key={child.key} service={child} />)}
                </ul>
            )}
        </li>
    );
}
