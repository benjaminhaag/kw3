import express, {
    type Request,
    type Response,
    type NextFunction,
} from 'express';

import {
    DiagramExporter,
    ExportBusyError,
    ExportTimeoutError,
} from './exporter.ts';

import { createHealthReporter, httpStatusFor, readBuildInfo } from './health.ts';
import { config } from './config.ts';

const port = 3000;

const exporter = new DiagramExporter(config.DIAGRAM_EDITOR_URL);

await exporter.start();

const app = express();

app.disable('x-powered-by');

// Internal only: no proxy route exists for the exporter.
const healthReporter = createHealthReporter({
    buildInfo: readBuildInfo('diagram-export'),
    checks: [{
        name: 'browser',
        required: true,
        probe: async () => exporter.isHealthy() ? 'healthy' : 'unhealthy',
    }],
});

app.get('/health', (_req, res) => {
    const healthy = exporter.isHealthy();
    res.setHeader('Cache-Control', 'no-store');
    res.status(healthy ? 200 : 503).json({ status: healthy ? 'healthy' : 'unhealthy' });
});

app.get('/health/details', async (_req, res) => {
    const details = await healthReporter.details();
    res.setHeader('Cache-Control', 'no-store');
    res.status(httpStatusFor(details.status)).json(details);
});

app.post(
    '/export/:format',
    express.raw({
        type: 'application/octet-stream',
        limit: '10mb',
    }),
    async (req: Request, res: Response): Promise<void> => {
        const { format } = req.params;
        const theme = req.query.theme ?? 'light';

        if (format !== 'svg') {
            res.status(400).json({
                error: 'Unsupported export format',
            });
            return;
        }

        if (theme !== 'light' && theme !== 'dark') {
            res.status(400).json({
                error: 'Unsupported export theme',
            });
            return;
        }

        if (!req.is('application/octet-stream')) {
            res.status(415).json({
                error: 'Unsupported content type',
            });
            return;
        }

        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
            res.status(400).json({
                error: 'Missing diagram content',
            });
            return;
        }

        try {
            const xml = req.body.toString('utf8');

            const svg = await exporter.exportSvg(xml, {
                theme,
            });

            res.setHeader('Cache-Control', 'no-store');
            res.setHeader('X-Content-Type-Options', 'nosniff');

            res.type('image/svg+xml').send(svg);
        } catch (error) {
            if (error instanceof ExportBusyError) {
                res.status(503).json({
                    error: error.message,
                });
                return;
            }

            if (error instanceof ExportTimeoutError) {
                res.status(504).json({
                    error: error.message,
                });
                return;
            }

            console.error('[Export]', error);

            res.status(500).json({
                error: 'SVG export failed',
            });
        }
    },
);

app.use((
    error: unknown,
    _req: Request,
    res: Response,
    next: NextFunction,
): void => {
    if (res.headersSent) {
        next(error);
        return;
    }

    if (
        error instanceof Error &&
        'type' in error &&
        error.type === 'entity.too.large'
    ) {
        res.status(413).json({
            error: 'Diagram exceeds maximum file size',
        });
        return;
    }

    console.error('[HTTP]', error);

    res.status(500).json({
        error: 'Internal server error',
    });
});

const server = app.listen(port, '0.0.0.0', () => {
    console.info(`[Server] Listening on port ${port}`);
});

let shuttingDown = false;

async function shutdown(): Promise<void> {
    if (shuttingDown) {
        return;
    }

    shuttingDown = true;

    console.info('[Server] Shutting down');

    try {
        await new Promise<void>((resolve, reject) => {
            server.close((error) => {
                if (error) {
                    reject(error);
                } else {
                    resolve();
                }
            });
        });
    } finally {
        await exporter.stop();
    }
}

function handleShutdown(): void {
    void shutdown().catch((error) => {
        console.error('[Shutdown]', error);
        process.exitCode = 1;
    });
}

process.on('SIGTERM', handleShutdown);
process.on('SIGINT', handleShutdown);