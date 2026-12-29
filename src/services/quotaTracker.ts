type QuotaListener = (stats: QuotaStats) => void;

export interface QuotaStats {
  reads: number;
  writes: number;
  lastUpdated: number;
}

let reads = 0;
let writes = 0;
const listeners = new Set<QuotaListener>();

function emit() {
  const snapshot: QuotaStats = { reads, writes, lastUpdated: Date.now() };
  listeners.forEach((fn) => fn(snapshot));
}

export function trackRead(count = 1) {
  if (count <= 0) return;
  reads += count;
  emit();
}

export function trackWrite(count = 1) {
  if (count <= 0) return;
  writes += count;
  emit();
}

export function resetQuotaStats() {
  reads = 0;
  writes = 0;
  emit();
}

export function getQuotaStats(): QuotaStats {
  return { reads, writes, lastUpdated: Date.now() };
}

export function subscribeQuota(listener: QuotaListener): () => void {
  listeners.add(listener);
  listener(getQuotaStats());
  return () => {
    listeners.delete(listener);
  };
}
