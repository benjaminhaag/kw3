import { readFile } from "node:fs/promises";
import { getFileType } from "./filetyperegistry.ts";

export async function loadTemplate(
    type: string
): Promise<Buffer> {
    const filename = getFileType(type)?.template;

    if (!filename) {
        throw new Error("TEMPLATE_NOT_FOUND");
    }

    return readFile(
        new URL(`../templates/${filename}`, import.meta.url)
    );
}