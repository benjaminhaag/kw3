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
    const { accessToken, theme } = useItemContext();

    const currentId = parseItemUrl(url);

    const [current, setCurrent] = useState<CurrentTarget>({
        state: currentId ? 'loading' : 'none',
    });
    const [directoryId, setDirectoryId] = useState(ROOT_ID);
    const [error, setError] = useState<string | null>(null);

    const accessTokenRef = useRef(accessToken);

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

    async function selectFile(id: string, signal: AbortSignal): Promise<boolean> {
        setError(null);
        try {
            const entry = await getEntry(id, accessTokenRef.current, signal);
            if (signal.aborted) return false;
            if (entry.id !== id || !isReferenceTarget(entry)) {
                setError('Only block documents can be referenced.');
                return false;
            }
            onSubmit(createReferenceUrl(entry), getReferenceText(text, getReferenceName(entry)));
            return true;
        } catch (error) {
            if (!signal.aborted) {
                setError(describeReferenceTargetProblem(getReferenceTargetProblem(error)));
            }
            return false;
        }
    }

    // Enter in the text field renames an existing reference in place.
    function handleTextSubmit(): void {
        if (!currentId) {
            return;
        }

        const name = current.state === 'available'
            ? getReferenceName(current.entry)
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
                    <strong>{getReferenceName(current.entry)}</strong>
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
                        onSelectFile={(entry, signal) => selectFile(entry.id, signal)}
                    />
                )}
            </div>
        </Components.FilePanel.TabPanel>
    );
}
