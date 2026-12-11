import {
    useComponentsContext,
    useDictionary,
} from '@blocknote/react';
import {
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
} from 'react';
import { RiText } from 'react-icons/ri';
import { getEntry, ROOT_ID } from '../fileApi';
import type { EntryMetadata } from '../fileApi';
import { useItemContext } from '../ItemContext';
import {
    createReferenceUrl,
    describeReferenceTargetProblem,
    getReferenceName,
    getReferenceTargetProblem,
    getReferenceText,
    isReferenceTarget,
    REFERENCE_FILTER,
} from '../itemReference';
import type { ReferenceTargetProblem } from '../itemReference';
import { parseItemUrl } from '../itemUrl';
import { ExplorerHost } from './ExplorerHost/ExplorerHost';

interface ReferenceTabProps {
    url: string;
    text: string;
    showTextField: boolean;
    onTextChange: (text: string) => void;
    onSubmit: (url: string, text: string) => void;
}

type CurrentTarget =
    | { state: 'none' | 'loading' }
    | { state: 'available'; entry: EntryMetadata }
    | { state: ReferenceTargetProblem };

export function ReferenceTab({
    url,
    text,
    showTextField,
    onTextChange,
    onSubmit,
}: ReferenceTabProps) {
    const Components = useComponentsContext()!;
    const dict = useDictionary();
    const { accessToken, theme, registry } = useItemContext();

    const currentId = parseItemUrl(url);

    const [current, setCurrent] = useState<CurrentTarget>({
        state: currentId ? 'loading' : 'none',
    });
    const [directoryId, setDirectoryId] = useState(ROOT_ID);
    const [error, setError] = useState<string | null>(null);

    const accessTokenRef = useRef(accessToken);
    const selection = useRef<AbortController | null>(null);

    useLayoutEffect(() => {
        accessTokenRef.current = accessToken;
    }, [accessToken]);

    // An existing reference opens the explorer next to its target.
    useEffect(() => {
        if (!currentId) {
            return;
        }

        const controller = new AbortController();

        getEntry(currentId, accessTokenRef.current, controller.signal).then(
            entry => {
                setCurrent({ state: 'available', entry });
                setDirectoryId(entry.parentId || ROOT_ID);
            },
            error => {
                if (!controller.signal.aborted) {
                    setCurrent({ state: getReferenceTargetProblem(error) });
                }
            },
        );

        return () => controller.abort();
    }, [currentId]);

    useEffect(() => () => selection.current?.abort(), []);

    function handleOpenEntry(id: string): void {
        selection.current?.abort();

        const controller = new AbortController();
        selection.current = controller;
        setError(null);

        getEntry(id, accessTokenRef.current, controller.signal).then(
            entry => {
                if (!isReferenceTarget(entry)) {
                    setError('Only block documents can be referenced.');
                    return;
                }

                onSubmit(
                    createReferenceUrl(entry),
                    getReferenceText(text, getReferenceName(entry, registry)),
                );
            },
            error => {
                if (!controller.signal.aborted) {
                    setError(describeReferenceTargetProblem(
                        getReferenceTargetProblem(error),
                    ));
                }
            },
        );
    }

    // Enter in the text field renames an existing reference in place.
    function handleTextSubmit(): void {
        if (!currentId) {
            return;
        }

        const name = current.state === 'available'
            ? getReferenceName(current.entry, registry)
            : '';
        const linkText = getReferenceText(text, name);

        if (linkText.trim()) {
            onSubmit(url, linkText);
        }
    }

    return (
        <Components.FilePanel.TabPanel>
            {showTextField && (
                <Components.Generic.Form.Root
                    onSubmit={handleTextSubmit}
                    submitButton="none"
                >
                    <Components.Generic.Form.TextInput
                        className="bn-text-input"
                        name="title"
                        icon={<RiText />}
                        placeholder={dict.link_toolbar.form.title_placeholder}
                        value={text}
                        onChange={event => onTextChange(event.currentTarget.value)}
                    />
                </Components.Generic.Form.Root>
            )}

            {current.state === 'available' && (
                <p className="text-sm">
                    Linked to{' '}
                    <strong>{getReferenceName(current.entry, registry)}</strong>
                </p>
            )}

            {(current.state === 'missing' || current.state === 'unavailable') && (
                <p role="status" className="text-sm">
                    {describeReferenceTargetProblem(current.state)}
                    {' '}Select another document to update the reference.
                </p>
            )}

            {error && (
                <p role="alert" className="text-sm text-destructive">
                    {error}
                </p>
            )}

            <div className="h-80 w-full min-w-0">
                {current.state !== 'loading' && (
                    <ExplorerHost
                        accessToken={accessToken}
                        theme={theme}
                        directoryId={directoryId}
                        readOnly={true}
                        filter={REFERENCE_FILTER}
                        onDirectoryChanged={setDirectoryId}
                        onOpenEntry={handleOpenEntry}
                    />
                )}
            </div>
        </Components.FilePanel.TabPanel>
    );
}
