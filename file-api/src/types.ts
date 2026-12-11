export interface EntryMetadata {
    id: string;
    name: string;
    parentId: string | null;
    type: "file" | "directory";
}

export interface FileDescriptor extends EntryMetadata {
    restoreEpoch?: string;
    type: "file";
    size: number;
    etag: string;
    modifiedDate: string;
}

export interface StoredFile {
    restoreEpoch?: string | null;
    descriptor: FileDescriptor;
    content: Buffer;
}

export interface DirectoryDescriptor extends EntryMetadata {
    type: "directory";
    modifiedDate: string;
}

export type EntryDescriptor =
    | FileDescriptor
    | DirectoryDescriptor;
