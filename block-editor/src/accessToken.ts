export function createAccessToken(initialToken: string) {
    let token = initialToken;

    return {
        get: (): string => token,
        set: (value: string): void => {
            token = value;
        },
    };
}
