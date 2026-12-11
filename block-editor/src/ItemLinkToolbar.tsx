import {
    DeleteLinkButton,
    EditLinkButton,
    LinkToolbar,
    useComponentsContext,
    useDictionary,
    type LinkToolbarProps,
} from '@blocknote/react';
import { RiExternalLinkFill } from 'react-icons/ri';
import { parseItemUrl } from './itemUrl';
import { wantsNewTab } from './itemLinks';
import { openLinkedItem } from './useEditorHost';

// BlockNote's own "open" button calls window.open(url), which cannot open
// kw3-item: URLs. Item links are opened by the host instead.
export function ItemLinkToolbar(props: LinkToolbarProps) {
    const Components = useComponentsContext()!;
    const dict = useDictionary();
    const id = parseItemUrl(props.url);
    if (!id) return <LinkToolbar {...props} />;

    return (
        <LinkToolbar {...props}>
            <EditLinkButton {...props} />
            <Components.LinkToolbar.Button
                className="bn-button"
                mainTooltip={dict.link_toolbar.open.tooltip}
                label={dict.link_toolbar.open.tooltip}
                isSelected={false}
                onClick={event => openLinkedItem(id, wantsNewTab(event))}
                icon={<RiExternalLinkFill />}
            />
            <DeleteLinkButton range={props.range} setToolbarOpen={props.setToolbarOpen} />
        </LinkToolbar>
    );
}
