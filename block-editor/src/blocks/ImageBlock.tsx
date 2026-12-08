import {
    createImageBlockConfig,
    imageParse,
} from '@blocknote/core';
import {
    createReactBlockSpec,
    ImageToExternalHTML,
    ResizableFileBlockWrapper,
} from '@blocknote/react';
import type {
    ReactCustomBlockRenderProps,
} from '@blocknote/react';
import { Image } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useItemContext } from '../ItemContext';
import { isItemUrl } from '../itemUrl';

type ImageBlockProps =
    ReactCustomBlockRenderProps<typeof createImageBlockConfig>;

function ImagePreview({
    block,
    editor,
}: ImageBlockProps) {
    const { theme } = useItemContext();

    const url = block.props.url;
    const itemTheme = isItemUrl(url) ? theme : undefined;

    const [downloadUrl, setDownloadUrl] =
        useState<string | undefined>();

    useEffect(() => {
        let active = true;

        async function resolveUrl(): Promise<void> {
            try {
                const resolvedUrl = editor.resolveFileUrl
                    ? await editor.resolveFileUrl(url)
                    : url;

                if (active) {
                    setDownloadUrl(resolvedUrl);
                }
            } catch (error) {
                if (active) {
                    setDownloadUrl(undefined);

                    console.error(
                        '[ImagePreview] URL resolution failed',
                        error,
                    );
                }
            }
        }

        void resolveUrl();

        return () => {
            active = false;
        };
    }, [editor, url, itemTheme]);

    return (
        <img
            className="bn-visual-media"
            src={downloadUrl}
            alt={block.props.name || ''}
            width={block.props.previewWidth}
            contentEditable={false}
            draggable={false}
        />
    );
}

function ImageBlock(props: ImageBlockProps) {
    return (
        <ResizableFileBlockWrapper
            {...(props as any)}
            buttonIcon={<Image size={24} />}
        >
            <ImagePreview {...props} />
        </ResizableFileBlockWrapper>
    );
}

export const createCustomImageBlockSpec = createReactBlockSpec(
    createImageBlockConfig,
    config => ({
        meta: {
            fileBlockAccept: ['image/*'],
        },
        render: ImageBlock,
        parse: imageParse(config),
        toExternalHTML: ImageToExternalHTML,
        runsBefore: ['file'],
    }),
);