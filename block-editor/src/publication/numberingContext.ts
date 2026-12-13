import { createContext, useContext, useMemo } from 'react';
import { sourceLabels, type NumberedHeading } from './numbering';

export interface PublicationNumbering {
    headings: readonly NumberedHeading[];
    byKey: ReadonlyMap<string, NumberedHeading>;
}

export const NumberingContext = createContext<PublicationNumbering>({ headings: [], byKey: new Map() });

/** The number of a section or import, e.g. "2.1". */
export function useHeadingNumber(blockId: string): string | undefined {
    return useContext(NumberingContext).byKey.get(blockId)?.label;
}

/** The numbers of an import instance's source headings, in document order. */
export function useSourceLabels(importId: string): readonly string[] {
    const { headings } = useContext(NumberingContext);
    // Stable identity while the labels are equal.
    const joined = useMemo(() => sourceLabels(headings, importId).join(' '), [headings, importId]);
    return useMemo(() => joined ? joined.split(' ') : [], [joined]);
}

/** The whole numbering, for later consumers such as an outline. */
export function usePublicationNumbering(): PublicationNumbering {
    return useContext(NumberingContext);
}
