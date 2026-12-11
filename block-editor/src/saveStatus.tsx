import { useEffect, useState } from 'react';
import type { AutosaveState } from './useAutosave';

const formatter = new Intl.RelativeTimeFormat('en', {
    numeric: 'always',
});

interface SaveStatusProps extends AutosaveState {
    onRetry: () => void;
    canRetry: boolean;
}

function formatRelativeTime(
    timestamp: number,
    now: number,
): string {
    const seconds = Math.max(
        0,
        Math.floor((now - timestamp) / 1000),
    );

    if (seconds < 10) {
        return 'just now';
    }

    if (seconds < 60) {
        return formatter.format(-seconds, 'second');
    }

    if (seconds < 3600) {
        return formatter.format(
            -Math.floor(seconds / 60),
            'minute',
        );
    }

    if (seconds < 86400) {
        return formatter.format(
            -Math.floor(seconds / 3600),
            'hour',
        );
    }

    return formatter.format(
        -Math.floor(seconds / 86400),
        'day',
    );
}

export function SaveStatus({
    status,
    lastSavedAt,
    hasUnsavedChanges,
    onRetry,
    canRetry,
}: SaveStatusProps) {
    const [now, setNow] = useState(Date.now);

    useEffect(() => {
        const interval = setInterval(() => {
            setNow(Date.now());
        }, 1000);

        return () => clearInterval(interval);
    }, []);

    return (
        <div
            className="save-status"
            role="status"
            data-status={status}
        >
            {status === 'checking' && <span>Checking saved version...</span>}
            {status === 'saving' && (
                <span>Saving...</span>
            )}

            {status === 'dirty' && (
                <span>Unsaved changes</span>
            )}

            {status === 'paused' && (
                <span>Waiting for synchronization</span>
            )}

            {status === 'locked' && (
                <span>Saving is temporarily blocked. Changes are unsaved and will be retried.</span>
            )}
            {status === 'restored' && (
                <span>This document was restored. Reopen it from the server to continue saving.</span>
            )}

            {status === 'error' && (
                <span>Warning: Save failed</span>
            )}

            {status === 'conflict' && (
                <span>
                    Warning: File conflict.
                    Automatic saving is blocked.
                    Your document has been retained.
                </span>
            )}

            <span title={new Date(lastSavedAt).toLocaleString()}>
                Last saved {formatRelativeTime(lastSavedAt, now)}
            </span>

            {hasUnsavedChanges && status !== 'dirty' && (
                <span>Unsaved changes</span>
            )}

            {status === 'error' && (
                <button
                    type="button"
                    className="save-status-retry"
                    disabled={!canRetry}
                    onClick={onRetry}
                >
                    Retry
                </button>
            )}
        </div>
    );
}
