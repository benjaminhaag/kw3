import { Mutex } from "async-mutex";

const locks = new Map<string, Mutex>();

export async function withEntryLock<T>(
    id: string | null,
    operation: () => Promise<T>
): Promise<T> {
    const key = id?.toLowerCase() ?? "root";

    let mutex = locks.get(key);

    if (!mutex) {
        mutex = new Mutex();
        locks.set(key, mutex);
    }

    try {
        return await mutex.runExclusive(operation);
    } finally {
        if (!mutex.isLocked()) {
            locks.delete(key);
        }
    }
}
