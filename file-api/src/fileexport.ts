import { getEffectiveFileType } from "./filetyperegistry.ts";

export type ExportTheme = "light" | "dark";

export interface FileExportResult {
    content: Buffer;
    contentType: string;
}

export class FileExportError extends Error {
    public readonly status: number;

    constructor(message: string, status: number) {
        super(message);

        this.name = "FileExportError";
        this.status = status;
    }
}

export async function exportFile(
    type: string,
    content: Buffer,
    format: string,
    theme: ExportTheme
): Promise<FileExportResult> {
    const fileType = getEffectiveFileType(type);

    if (!fileType) {
        throw new FileExportError(
            "Unsupported file type",
            400
        );
    }

    const config = fileType.export;

    if (!config) {
        throw new FileExportError(
            "File type does not support export",
            400
        );
    }

    if (!config.formats.includes(format)) {
        throw new FileExportError(
            "Unsupported export format",
            400
        );
    }

    const url = new URL(
        `/export/${encodeURIComponent(format)}`,
        config.providerUrl
    );

    url.searchParams.set("theme", theme);

    const signal = AbortSignal.timeout(40000);

    try {
        const response = await fetch(url, {
            method: "POST",
            headers: {
                "Content-Type": "application/octet-stream"
            },
            body: new Uint8Array(content),
            signal,
            redirect: "error"
        });

        if (!response.ok) {
            await response.body?.cancel();

            switch (response.status) {
                case 413:
                    throw new FileExportError(
                        "File exceeds export size limit",
                        413
                    );

                case 503:
                    throw new FileExportError(
                        "Export provider is busy",
                        503
                    );

                case 504:
                    throw new FileExportError(
                        "Export provider timed out",
                        504
                    );

                default:
                    throw new FileExportError(
                        "Export provider failed",
                        502
                    );
            }
        }

        const contentType = response.headers.get("content-type");

        if (!contentType) {
            await response.body?.cancel();

            throw new FileExportError(
                "Missing export content type",
                502
            );
        }

        return {
            content: Buffer.from(await response.arrayBuffer()),
            contentType
        };
    } catch (error) {
        if (error instanceof FileExportError) {
            throw error;
        }

        if (signal.aborted) {
            throw new FileExportError(
                "Export provider timed out",
                504
            );
        }

        console.error("[FileExport]", error);

        throw new FileExportError(
            "Export provider unavailable",
            502
        );
    }
}