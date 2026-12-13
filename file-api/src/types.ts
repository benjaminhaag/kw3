import type { FileTypeId } from "./filetyperegistry.ts";

export type EntryType = "directory" | FileTypeId;

export interface EntryMetadata {
    id: string;
    name: string;
    title: string | null;
    parentId: string | null;
    readonly type: EntryType;
}

export interface FileDescriptor extends EntryMetadata {
    readonly type: FileTypeId;
    restoreEpoch?: string;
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
    readonly type: "directory";
    modifiedDate: string;
}

export type EntryDescriptor =
    | FileDescriptor
    | DirectoryDescriptor;
