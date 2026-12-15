import {
    createImageBlockConfig,
    imageParse,
} from '@blocknote/core';
import {
    createReactBlockSpec,
    ImageToExternalHTML,
} from '@blocknote/react';
import { ImageBlock } from './ImageBlockView';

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