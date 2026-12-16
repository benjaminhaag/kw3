import { chromium, type Browser, type BrowserContext } from 'playwright';

export type ExportTheme = 'light' | 'dark';

export interface ExportOptions {
    theme: ExportTheme;
}

export class ExportBusyError extends Error {
    constructor() {
        super('Maximum number of concurrent exports reached');
        this.name = 'ExportBusyError';
    }
}

export class ExportTimeoutError extends Error {
    constructor() {
        super('SVG export timed out');
        this.name = 'ExportTimeoutError';
    }
}

export class DiagramExporter {
    private browser: Browser | null = null;
    private activeExports = 0;

    private readonly diagramEditorUrl: URL;
    private readonly maxConcurrentExports: number;
    private readonly exportTimeout: number;

    constructor(
        diagramEditorUrl: string,
        maxConcurrentExports = 2,
        exportTimeout = 30000,
    ) {
        this.diagramEditorUrl = new URL(diagramEditorUrl);
        this.maxConcurrentExports = maxConcurrentExports;
        this.exportTimeout = exportTimeout;
    }

    isHealthy(): boolean {
        return this.browser !== null && this.browser.isConnected();
    }

    async start(): Promise<void> {
        if (this.browser !== null) {
            throw new Error('Exporter already started');
        }

        this.browser = await chromium.launch({
            headless: true,
        });

        console.info('[Exporter] Browser started');
    }

    async stop(): Promise<void> {
        const browser = this.browser;

        this.browser = null;

        if (browser !== null) {
            await browser.close();

            console.info('[Exporter] Browser stopped');
        }
    }

    async exportSvg(
        xml: string,
        options: ExportOptions,
    ): Promise<string> {
        const browser = this.browser;

        if (browser === null || !browser.isConnected()) {
            throw new Error('Exporter is not available');
        }

        if (this.activeExports >= this.maxConcurrentExports) {
            throw new ExportBusyError();
        }

        this.activeExports++;

        let context: BrowserContext | null = null;
        let timeout: ReturnType<typeof setTimeout> | undefined;

        try {
            context = await browser.newContext({
                serviceWorkers: 'block',
                colorScheme: options.theme,
            });

            await context.route('**/*', async (route) => {
                const url = new URL(route.request().url());

                if (url.origin === this.diagramEditorUrl.origin) {
                    await route.continue();
                } else {
                    await route.abort();
                }
            });

            await context.routeWebSocket('**/*', (socket) => {
                socket.close();
            });

            const page = await context.newPage();

            page.on('pageerror', (error) => {
                console.error('[Exporter] Browser error:', error.message);
            });

            const exportTask = async (): Promise<string> => {
                await page.goto(
                    new URL('/export3.html', this.diagramEditorUrl).href,
                );

                await page.waitForFunction(
                    () => typeof (window as any).HeadlessEditorUi === 'function',
                );

                return page.evaluate(async ({ xml, theme }) => {
                    const editorUi = new (window as any).HeadlessEditorUi();

                    editorUi.setFileData(xml);

                    await document.fonts.ready;

                    return new Promise<string>((resolve, reject) => {
                        try {
                            editorUi.exportSvg(
                                1,          // scale
                                true,       // transparentBackground
                                true,       // ignoreSelection
                                false,      // addShadow
                                false,      // editable
                                true,       // embedImages
                                0,          // border
                                false,      // noCrop
                                true,       // currentPage
                                null,       // linkTarget
                                theme,      // theme
                                null,       // exportType
                                true,       // embedFonts
                                (svg: string) => {
                                    resolve(svg);
                                },
                            );
                        } catch (error) {
                            reject(error);
                        }
                    });
                }, {
                    xml,
                    theme: options.theme,
                });
            };

            const timeoutTask = new Promise<never>((_, reject) => {
                timeout = setTimeout(() => {
                    reject(new ExportTimeoutError());
                }, this.exportTimeout);
            });

            return await Promise.race([
                exportTask(),
                timeoutTask,
            ]);
        } finally {
            clearTimeout(timeout);

            try {
                await context?.close();
            } finally {
                this.activeExports--;
            }
        }
    }
}