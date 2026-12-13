import {
    useCallback,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    type ReactNode,
} from 'react';
import { useBlocker } from 'react-router';
import {
    LeaveGuardsContext,
    targetForLocation,
    type LeaveGuard,
    type LeaveTarget,
} from './leaveGuards';

/**
 * The single router blocker of the application. Components register leave
 * guards instead of calling useBlocker themselves (react-router supports only
 * one blocker). Router navigation and in-page context changes both go through
 * `request`, so dialogs never run concurrently or recursively.
 */
export function LeaveGuardProvider({ children }: { children: ReactNode }) {
    const guards = useRef(new Set<LeaveGuard>());
    const running = useRef(false);

    const register = useCallback((guard: LeaveGuard) => {
        guards.current.add(guard);
        return () => {
            guards.current.delete(guard);
        };
    }, []);

    const wouldBlock = useCallback((target: LeaveTarget) =>
        [...guards.current].some(guard => guard.shouldBlock(target)), []);

    const request = useCallback(async (target: LeaveTarget) => {
        if (running.current) return false;
        running.current = true;
        try {
            const ordered = [...guards.current].sort((a, b) => a.order - b.order);
            for (const guard of ordered) {
                // A guard can unregister (e.g. unmount) while an earlier one asks.
                if (!guards.current.has(guard) || !guard.shouldBlock(target)) continue;
                if (!await guard.confirm(target)) return false;
            }
            return true;
        } finally {
            running.current = false;
        }
    }, []);

    const blocker = useBlocker(({ nextLocation }) => wouldBlock(targetForLocation(nextLocation)));
    const blockerRef = useRef(blocker);
    useLayoutEffect(() => {
        blockerRef.current = blocker;
    });
    const handled = useRef<string | null>(null);

    useEffect(() => {
        if (blocker.state !== 'blocked') {
            handled.current = null;
            return;
        }
        const key = blocker.location.key;
        // Effects can run twice (StrictMode). Handle each blocked navigation once.
        if (handled.current === key) return;
        handled.current = key;
        const settle = (proceed: boolean) => {
            const current = blockerRef.current;
            if (current.state !== 'blocked' || current.location.key !== key) return;
            if (proceed) current.proceed();
            else current.reset();
        };
        if (running.current) {
            settle(false);
            return;
        }
        void request(targetForLocation(blocker.location)).then(settle, () => settle(false));
    }, [blocker, request]);

    const value = useMemo(() => ({ register, wouldBlock, request }), [register, wouldBlock, request]);

    return (
        <LeaveGuardsContext.Provider value={value}>
            {children}
        </LeaveGuardsContext.Provider>
    );
}

