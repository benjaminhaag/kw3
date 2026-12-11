// The editor mode follows the file type reported by the File API, never a
// user preference or an iframe parameter. The collaboration backend
// determines the same type independently and refuses mismatching editors.
export type DocumentMode = 'block' | 'publication';

export function documentModeFromName(name: string): DocumentMode | undefined {
    const extension = /\.([^.]+)$/.exec(name)?.[1].toLowerCase();

    return extension === 'block' || extension === 'publication'
        ? extension
        : undefined;
}

