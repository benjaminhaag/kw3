import {
    DeleteLinkButton,
    LinkToolbar,
    OpenLinkButton,
    useComponentsContext,
    useDictionary,
    type LinkToolbarProps,
} from '@blocknote/react';
import { RiExternalLinkFill } from 'react-icons/ri';
import { EditLinkButton } from './components/LinkButtons';
import { useItemContext } from './ItemContext';
import { parseItemUrl } from './itemUrl';
import { wantsNewTab } from './itemLinks';

// BlockNote's link toolbar with the tabbed link dialog. Its own "open" button
// calls window.open(url), which cannot open kw3-item: URLs, so internal
// references are opened through the host instead.
export function ItemLinkToolbar(props: LinkToolbarProps) {
    const Components = useComponentsContext()!;
    const dict = useDictionary();
    const { openItem } = useItemContext();
    const id = parseItemUrl(props.url);

    return (
        <LinkToolbar {...props}>
            <EditLinkButton {...props} />
            {id ? (
                <Components.LinkToolbar.Button
                    className="bn-button"
                    mainTooltip={dict.link_toolbar.open.tooltip}
                    label={dict.link_toolbar.open.tooltip}
                    isSelected={false}
                    onClick={event => openItem(id, wantsNewTab(event))}
                    icon={<RiExternalLinkFill />}
                />
            ) : (
                <OpenLinkButton url={props.url} />
            )}
            <DeleteLinkButton range={props.range} setToolbarOpen={props.setToolbarOpen} />
        </LinkToolbar>
    );
}
