import { readFile } from "node:fs/promises";
import { getTemplateFilename } from "./filetyperegistry.ts";

export async function loadTemplate(
    template: string
): Promise<Buffer> {
    const filename = getTemplateFilename(template);

    if (!filename) {
        throw new Error("TEMPLATE_NOT_FOUND");
    }

    return readFile(
        new URL(`../templates/${filename}`, import.meta.url)
    );
}