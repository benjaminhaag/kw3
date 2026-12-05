import { readFile } from "node:fs/promises";

const templates = new Map<string, URL>([
    [
        "blank.drawio",
        new URL("../templates/blank.drawio", import.meta.url)
    ]
]);

export async function loadTemplate(
    template: string
): Promise<Buffer> {
    const path = templates.get(template);

    if (!path) {
        throw new Error("TEMPLATE_NOT_FOUND");
    }

    return readFile(path);
}