// Host wiring of the service health discovery. No UI and no polling: call
// `refreshServiceHealth()` (or `useServiceHealth().refresh`) when needed.
import { useSyncExternalStore } from 'react';
import { getFileTypes } from '@/api/fileApi';
import { config, healthTokenUrlPrefixes } from '@/config';
import { keycloak } from '../auth';
import { createHealthDiscovery, type HealthSnapshot } from './discovery';

const origin = window.location.origin;
const fileApiDetails = `${config.FILE_API_URL.replace(/\/+$/, '')}/health/details`;

const discovery = createHealthDiscovery({
    fetch: (input, init) => window.fetch(input, init),
    async getToken() {
        if (!keycloak.authenticated) return null;
        await keycloak.updateToken(30).catch(() => false);
        return keycloak.token ?? null;
    },
    async listEditors() {
        const types = await getFileTypes();
        return Object.fromEntries(Object.entries(types).map(([id, type]) => [id, type.editor]));
    },
    origin,
    core: [
        { name: 'host', detailsUrl: new URL('health/details', new URL(import.meta.env.BASE_URL, origin)).href },
        { name: 'file-api', detailsUrl: fileApiDetails },
        { name: 'explorer', detailsUrl: new URL('health/details', new URL(config.EXPLORER_URL, origin)).href },
    ],
    identityProviderUrl: `${config.OIDC_URL.replace(/\/+$/, '')}/realms/${encodeURIComponent(config.OIDC_REALM)}/.well-known/openid-configuration`,
    trustedPrefixes: healthTokenUrlPrefixes,
});

export interface ServiceHealthState {
    /** The newest completed discovery, kept while a refresh runs. */
    snapshot: HealthSnapshot | null;
    refreshing: boolean;
    /** The last refresh failed as a whole; `snapshot` is older. */
    failed: boolean;
}

let state: ServiceHealthState = { snapshot: null, refreshing: false, failed: false };
let inFlight = 0;
const listeners = new Set<() => void>();

function update(next: Partial<ServiceHealthState>) {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
}

export function refreshServiceHealth(): Promise<HealthSnapshot> {
    inFlight++;
    update({ refreshing: true });
    return discovery.refresh().then(result => {
        // A newer run may already have been published.
        if (!state.snapshot || result.generation > state.snapshot.generation) update({ snapshot: result, failed: false });
        return result;
    }, error => {
        update({ failed: true });
        throw error;
    }).finally(() => {
        if (--inFlight === 0) update({ refreshing: false });
    });
}

/** Requests a first discovery unless one exists or runs. Later visits reuse it. */
export function ensureServiceHealth(): void {
    if (!state.snapshot && inFlight === 0) void refreshServiceHealth().catch(() => undefined);
}

function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export function useServiceHealth() {
    const current = useSyncExternalStore(subscribe, () => state);
    return { ...current, refresh: refreshServiceHealth };
}
