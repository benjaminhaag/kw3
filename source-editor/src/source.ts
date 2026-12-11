export const sourceTypes = {
    'article-journal': ['Journal article', 'author', 'title', 'journal', 'issued', 'volume', 'issue', 'page', 'DOI', 'URL'],
    book: ['Book', 'author', 'title', 'issued', 'publisher', 'edition', 'ISBN', 'URL'],
    chapter: ['Book chapter', 'author', 'chapterTitle', 'bookTitle', 'editor', 'issued', 'publisher', 'page', 'DOI', 'URL'],
    webpage: ['Website', 'author', 'title', 'website', 'issued', 'accessed', 'URL'],
    report: ['Report', 'author', 'title', 'institution', 'issued', 'reportNumber', 'DOI', 'URL'],
    'paper-conference': ['Conference paper', 'author', 'title', 'proceedings', 'issued', 'page', 'DOI', 'URL'],
    standard: ['Standard', 'organization', 'title', 'standardNumber', 'issued', 'URL'],
    thesis: ['Thesis', 'author', 'title', 'university', 'issued', 'genre', 'URL'],
} as const;

export const fields = {
    author: ['author', 'Authors'],
    editor: ['editor', 'Editors'],
    organization: ['author', 'Organizations'],
    title: ['title', 'Title'],
    chapterTitle: ['title', 'Chapter title'],
    journal: ['container-title', 'Journal'],
    bookTitle: ['container-title', 'Book title'],
    website: ['container-title', 'Website name'],
    proceedings: ['container-title', 'Proceedings / conference'],
    publisher: ['publisher', 'Publisher'],
    institution: ['publisher', 'Institution'],
    university: ['publisher', 'University'],
    issued: ['issued', 'Publication date'],
    accessed: ['accessed', 'Access date'],
    volume: ['volume', 'Volume'],
    issue: ['issue', 'Issue'],
    page: ['page', 'Pages'],
    edition: ['edition', 'Edition'],
    reportNumber: ['number', 'Report number'],
    standardNumber: ['number', 'Standard number'],
    genre: ['genre', 'Thesis type'],
    DOI: ['DOI', 'DOI'],
    ISBN: ['ISBN', 'ISBN'],
    URL: ['URL', 'URL'],
} as const;

export type SourceType = keyof typeof sourceTypes;
export type Person = Record<string, unknown> & { given?: string; family?: string; literal?: string };
export type SourceDate = Record<string, unknown> & { 'date-parts'?: number[][]; literal?: string; raw?: string };
export type SourceDocument = Record<string, unknown> & {
    formatVersion: 1;
    source: Record<string, unknown> & {
        type: SourceType;
        author?: Person[];
        editor?: Person[];
        issued?: SourceDate;
        accessed?: SourceDate;
    };
};

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isText(value: unknown): boolean {
    return value === undefined || typeof value === 'string';
}

function validDateParts(parts: unknown): parts is number[] {
    if (!Array.isArray(parts) || parts.length < 1 || parts.length > 3 ||
        !parts.every(Number.isSafeInteger)) return false;

    const [year, month, day] = parts;
    if (month === undefined) return true;
    if (month < 1 || month > 12) return false;
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return day === undefined || (day >= 1 && day <= days[month - 1]);
}

export function parseDateInput(text: string): number[] | null {
    if (!/^\d{4}(?:-\d{2}){0,2}$/.test(text)) return null;
    const parts = text.split('-').map(Number);
    return validDateParts(parts) ? parts : null;
}

export function displayDate(date: SourceDate | undefined): string {
    return date?.['date-parts']?.map(parts =>
        parts.map((value, index) => String(value).padStart(index === 0 ? 4 : 2, '0')).join('-')
    ).join(' / ') ?? date?.literal ?? date?.raw ?? '';
}

function validField(key: string, value: unknown): boolean {
    if (value === undefined) return true;
    if (key === 'author' || key === 'editor') {
        return Array.isArray(value) && value.every(person =>
            isRecord(person) && ['given', 'family', 'literal'].every(part => isText(person[part])),
        );
    }
    if (key === 'issued' || key === 'accessed') {
        if (!isRecord(value) || !isText(value.literal) || !isText(value.raw)) return false;
        const parts = value['date-parts'];
        return parts === undefined || (Array.isArray(parts) &&
            parts.length >= 1 && parts.length <= 2 && parts.every(validDateParts));
    }
    if (['volume', 'issue', 'edition', 'number', 'page'].includes(key) && typeof value === 'number') {
        return Number.isFinite(value);
    }
    return typeof value === 'string';
}

export function parseSourceDocument(content: string): SourceDocument {
    const data: unknown = JSON.parse(content);
    if (!isRecord(data) || data.formatVersion !== 1) {
        throw new Error('Unsupported source format version.');
    }
    const source = data.source;
    if (!isRecord(source) || typeof source.type !== 'string' || !Object.hasOwn(sourceTypes, source.type)) {
        throw new Error('Unsupported or missing source type.');
    }
    for (const [key] of Object.values(fields)) {
        if (!validField(key, source[key])) throw new Error('Invalid source field "' + key + '".');
    }
    return data as SourceDocument;
}
