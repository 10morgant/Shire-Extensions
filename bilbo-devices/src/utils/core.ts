
export function mergeUnique(builtin: readonly string[], custom: readonly string[]): string[] {
    return [...new Set([...builtin, ...custom])];
}

