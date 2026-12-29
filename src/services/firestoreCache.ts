interface CacheEntry<T> {
  data: T;
  expiresAt: number;
  fetchedAt: number;
}

const DEFAULT_TTL_MS = 4 * 60 * 1000; // 4 minutos
const store = new Map<string, CacheEntry<unknown>>();

export function getCached<T>(key: string): { data: T; fetchedAt: number } | null {
  const entry = store.get(key) as CacheEntry<T> | undefined;
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    store.delete(key);
    return null;
  }
  return { data: entry.data, fetchedAt: entry.fetchedAt };
}

export function setCached<T>(key: string, data: T, ttlMs = DEFAULT_TTL_MS): void {
  const now = Date.now();
  store.set(key, {
    data,
    fetchedAt: now,
    expiresAt: now + ttlMs,
  });
}

export function invalidateCache(prefix?: string): void {
  if (!prefix) {
    store.clear();
    return;
  }
  for (const key of store.keys()) {
    if (key.startsWith(prefix)) {
      store.delete(key);
    }
  }
}

export function getCacheSnapshot(): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of store.entries()) {
    out[k] = v.data;
  }
  return out;
}
