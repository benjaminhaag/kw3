// Whether a section or import is open is view state of this browser, like
// BlockNote's toggle blocks (same storage key), but open by default so a
// publication opens fully expanded.
export const toggledState = {
    get: (block: { id: string }) =>
        window.localStorage.getItem(`toggle-${block.id}`) !== 'false',
    set: (block: { id: string }, open: boolean) =>
        window.localStorage.setItem(`toggle-${block.id}`, open ? 'true' : 'false'),
};

