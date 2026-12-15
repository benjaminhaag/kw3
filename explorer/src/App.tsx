import { ExplorerLoading } from '@/components/Explorer/ExplorerLoading';
import { useEffect, useLayoutEffect, useState } from 'react';
import { Toaster } from 'sonner';
import { useExplorerHost } from './useExplorerHost';
import { initializeFileTypes } from './lib/fileTypes';
import ExplorerPage from './pages/ExplorerPage';
import type { ExplorerSession, ExplorerEvent } from './protocol';
import type { SelectionRequest } from './useExplorerHost';

interface ExplorerSessionViewProps {
    session: ExplorerSession;
    clearRequest: { directoryId: string; id: string } | null;
    selectionRequest: SelectionRequest | null;
    refreshRevision: number;
    onNavigate: (id: string) => void;
    onEvent: (event: ExplorerEvent) => void;
}

function ExplorerSessionView({
    session,
    clearRequest,
    selectionRequest,
    refreshRevision,
    onNavigate,
    onEvent,
}: ExplorerSessionViewProps) {
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    useLayoutEffect(() => {
        document.documentElement.classList.toggle(
            'dark',
            session.theme === 'dark',
        );

        document.documentElement.style.colorScheme = session.theme;
    }, [session.theme]);

    useEffect(() => {
        let active = true;

        async function initialize(): Promise<void> {
            try {
                await initializeFileTypes();

                if (active) {
                    setLoading(false);
                }
            } catch (error) {
                if (active) {
                    setError(
                        error instanceof Error
                            ? error.message
                            : 'Explorer initialization failed',
                    );

                    setLoading(false);
                }
            }
        }

        void initialize();

        return () => {
            active = false;
        };
    }, []);

    if (loading) {
        return <ExplorerLoading />;
    }

    if (error) {
        return <div className="p-4 text-red-500">{error}</div>;
    }

    return (
        <div className="h-dvh w-full overflow-hidden">
            <ExplorerPage
                key={session.directoryId}
                clearRequest={clearRequest}
                selectionRequest={selectionRequest}
                directoryId={session.directoryId}
                readOnly={session.readOnly}
                refreshRevision={refreshRevision}
                filter={session.filter}
                search={session.search}
                queryRevision={session.queryRevision}
                onNavigate={onNavigate}
                onEvent={onEvent}
            />

            <Toaster
                position="bottom-right"
                theme={session.theme}
                richColors
            />
        </div>
    );
}

export default function App() {
    const {
        session,
        sessionRevision,
        clearRequest,
        selectionRequest,
        sendEvent,
        navigate,
        refreshRevision,
    } = useExplorerHost();

    if (window.parent === window) {
        return (
            <div className="p-4">
                Explorer requires a host application.
            </div>
        );
    }

    if (!session) {
        return (
            <div className="p-4">
                Waiting for host...
            </div>
        );
    }

    return (
        <ExplorerSessionView
            key={sessionRevision}
            clearRequest={clearRequest}
            selectionRequest={selectionRequest}
            session={session}
            refreshRevision={refreshRevision}
            onNavigate={navigate}
            onEvent={sendEvent}
        />
    );
}