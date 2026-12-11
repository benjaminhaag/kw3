export function hasDatabaseCode(error: unknown, code: string): boolean {
    return error instanceof Error && (
        ("code" in error && error.code === code) || hasDatabaseCode(error.cause, code)
    );
}

export function isUniqueViolation(
    error: unknown,
    constraint: string
): boolean {
    if (!(error instanceof Error)) {
        return false;
    }

    if (
        "code" in error &&
        error.code === "23505" &&
        "constraint" in error &&
        error.constraint === constraint
    ) {
        return true;
    }

    return isUniqueViolation(error.cause, constraint);
}
