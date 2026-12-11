import { schema } from './schema';
import { isValidEditorLink } from './itemUrl';
import { handleEditorLinkClick } from './itemLinks';
import type { OpenItem } from './itemLinks';

export type ResolveFileUrl = (url: string) => Promise<string>;

// Everything that defines how block document content renders: the block
// schema with its content renderers, item resolution for images and draw.io
// diagrams, and kw3-item: link handling. The block editor and the read-only
// rendering of imported blocks share it, so a content type is implemented once.
export function blockContentOptions(
    resolveFileUrl: ResolveFileUrl,
    openItem: OpenItem,
) {
    return {
        schema,
        resolveFileUrl,
        links: {
            isValidLink: isValidEditorLink,
            onClick: (event: MouseEvent) => handleEditorLinkClick(event, openItem),
        },
    };
}
