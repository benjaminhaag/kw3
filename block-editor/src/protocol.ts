export type EditorTheme = 'light' | 'dark';

export interface EditorInitAction {
    action: 'init';
    id: string;
    accessToken: string;
    theme: EditorTheme;
}

export interface EditorUpdateAccessTokenAction {
    action: 'updateAccessToken';
    accessToken: string;
}

export interface EditorUpdateThemeAction {
    action: 'updateTheme';
    theme: EditorTheme;
}

export type EditorAction =
    | EditorInitAction
    | EditorUpdateAccessTokenAction
    | EditorUpdateThemeAction;

export interface EditorReadyEvent {
    event: 'ready';
}

export interface EditorOpenItemEvent {
    event: 'openItem';
    id: string;
    newTab: boolean;
}

export type EditorEvent = EditorReadyEvent | EditorOpenItemEvent;
