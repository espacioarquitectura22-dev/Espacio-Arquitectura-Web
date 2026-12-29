import {
  addDoc,
  collection,
  doc,
  runTransaction,
  serverTimestamp,
} from 'firebase/firestore';
import { getDb } from './firebase';
import { trackRead, trackWrite } from './quotaTracker';
import { ROOT_ADMIN_EMAILS, type TimestampLike } from '@/src/types/ea';

export function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) clean[k] = v;
  }
  return clean;
}

export function mergeAdminEmails(extra: string[] = []): string[] {
  const set = new Set<string>([
    ...ROOT_ADMIN_EMAILS.map((e) => e.toLowerCase()),
    ...extra.map((e) => e.trim().toLowerCase()).filter(Boolean),
  ]);
  return Array.from(set);
}

export async function reserveFolioSequence(
  counterCollection:
    | 'requisition_counters'
    | 'purchase_counters'
    | 'payable_counters'
    | 'inventory_counters'
    | 'progress_counters'
    | 'task_counters',
  prefix: 'REQ' | 'CMP' | 'CXP' | 'INV' | 'AVN' | 'PEN',
  count = 1,
): Promise<string[]> {
  if (count < 1 || count > 150) {
    throw new Error('El lote de folios debe estar entre 1 y 150.');
  }
  const db = getDb();
  const ref = doc(db, counterCollection, 'global');

  const startSeq = await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    trackRead(1);
    const current = snap.exists() ? Number(snap.data().nextSequence || 1) : 1;
    tx.set(
      ref,
      {
        nextSequence: current + count,
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
    trackWrite(1);
    return current;
  });

  const folios: string[] = [];
  for (let i = 0; i < count; i++) {
    folios.push(`${prefix}-${String(startSeq + i).padStart(4, '0')}`);
  }
  return folios;
}

export async function logAuditEvent(params: {
  module: string;
  action: string;
  entityId?: string;
  entityFolio?: string;
  summary: string;
  actorEmail: string;
  actorName?: string;
  visibleToEmails?: string[];
}): Promise<void> {
  try {
    const db = getDb();
    await addDoc(
      collection(db, 'audit_logs'),
      stripUndefined({
        module: params.module,
        action: params.action,
        entityId: params.entityId || '',
        entityFolio: params.entityFolio || '',
        summary: params.summary.slice(0, 400),
        actorEmail: params.actorEmail.toLowerCase(),
        actorName: params.actorName || params.actorEmail,
        visibleToEmails: mergeAdminEmails(params.visibleToEmails || [params.actorEmail]),
        createdAt: serverTimestamp(),
      }),
    );
    trackWrite(1);
  } catch {
    // No interrumpir flujo principal si falla bitácora secundaria
  }
}

export function formatMxn(amount: number | undefined | null): string {
  const value = Number(amount || 0);
  return new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: 'MXN',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

export function formatTimestamp(value: TimestampLike): string {
  if (!value) return '—';
  let date: Date | null = null;
  if (typeof value === 'string' || typeof value === 'number') {
    date = new Date(value);
  } else if (value instanceof Date) {
    date = value;
  } else if (typeof value === 'object') {
    if (typeof value.toDate === 'function') {
      date = value.toDate();
    } else if (typeof value.seconds === 'number') {
      date = new Date(value.seconds * 1000);
    }
  }
  if (!date || Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('es-MX', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function todayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function extractFirestoreError(err: unknown): string {
  if (!err) return 'Error desconocido.';
  if (typeof err === 'string') return err;
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('permission-denied')) {
    return 'Permiso denegado por las reglas de seguridad de Firestore. Verifica tu rol o el filtro de alcance.';
  }
  if (msg.includes('failed-precondition') || msg.includes('index')) {
    return 'Esta consulta requiere un índice compuesto en Firestore. Revisa la consola de Firebase.';
  }
  if (msg.includes('resource-exhausted')) {
    return 'Se alcanzó temporalmente el límite de cuota gratuita de Firebase Spark.';
  }
  return msg;
}
