import { LinkToolbarExtension } from '@blocknote/core/extensions';
import {
    ScreenReaderOnlySubmit,
    useComponentsContext,
    useDictionary,
    useExtension,
    type LinkToolbarProps,
} from '@blocknote/react';
import { useState } from 'react';
import { RiLink, RiText } from 'react-icons/ri';
import {
    getLinkDialogTab,
    LINK_TAB,
    normalizeLinkUrl,
    REFERENCE_TAB,
} from '../itemReference';
import { ReferenceTab } from './ReferenceTab';

export type LinkDialogProps = Pick<
    LinkToolbarProps,
    'url' | 'text' | 'range' | 'setToolbarOpen' | 'setToolbarPositionFrozen'
> & {
    showTextField?: boolean;
};

// BlockNote's link form, split into a "Link" tab for URLs and a "Reference"
// tab for internal documents. Both write the same link mark.
export function LinkDialog(props: LinkDialogProps) {
    const Components = useComponentsContext()!;
    const { editLink } = useExtension(LinkToolbarExtension);

    const [openTab, setOpenTab] = useState(() => getLinkDialogTab(props.url));
    const [url, setUrl] = useState(props.url);
    const [text, setText] = useState(props.text);
    const showTextField = props.showTextField !== false;

    function submit(href: string, linkText: string): void {
        editLink(href, linkText, props.range.from);
        props.setToolbarOpen?.(false);
        props.setToolbarPositionFrozen?.(false);
    }

    return (
        // A fixed width keeps the popover from resizing between the tabs.
        <Components.FilePanel.Root
            className="bn-panel w-[29rem]"
            defaultOpenTab={openTab}
            openTab={openTab}
            setOpenTab={setOpenTab}
            loading={false}
            tabs={[
                {
                    name: REFERENCE_TAB,
                    tabPanel: (
                        <ReferenceTab
                            url={props.url}
                            text={text}
                            showTextField={showTextField}
                            onTextChange={setText}
                            onSubmit={submit}
                        />
                    ),
                },
                {
                    name: LINK_TAB,
                    tabPanel: (
                        <LinkTab
                            url={url}
                            text={text}
                            showTextField={showTextField}
                            onUrlChange={setUrl}
                            onTextChange={setText}
                            onSubmit={() => submit(normalizeLinkUrl(url), text)}
                        />
                    ),
                },
            ]}
        />
    );
}

interface LinkTabProps {
    url: string;
    text: string;
    showTextField: boolean;
    onUrlChange: (url: string) => void;
    onTextChange: (text: string) => void;
    onSubmit: () => void;
}

function LinkTab(props: LinkTabProps) {
    const Components = useComponentsContext()!;
    const dict = useDictionary();

    return (
        <Components.FilePanel.TabPanel>
            <Components.Generic.Form.Root
                onSubmit={props.onSubmit}
                submitButton={<ScreenReaderOnlySubmit />}
            >
                <Components.Generic.Form.TextInput
                    className="bn-text-input"
                    name="url"
                    icon={<RiLink />}
                    autoFocus={true}
                    placeholder={dict.link_toolbar.form.url_placeholder}
                    value={props.url}
                    onChange={event => props.onUrlChange(event.currentTarget.value)}
                />
                {props.showTextField && (
                    <Components.Generic.Form.TextInput
                        className="bn-text-input"
                        name="title"
                        icon={<RiText />}
                        placeholder={dict.link_toolbar.form.title_placeholder}
                        value={props.text}
                        onChange={event => props.onTextChange(event.currentTarget.value)}
                    />
                )}
            </Components.Generic.Form.Root>
        </Components.FilePanel.TabPanel>
    );
}
