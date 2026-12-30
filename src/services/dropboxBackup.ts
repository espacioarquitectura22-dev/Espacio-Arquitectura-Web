import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { getDb } from './firebase';
import { buildCsv } from './csvUtils';
import {
  buildTimestampFolder,
  DROPBOX_ROOT,
  dropboxEnsureFolder,
  dropboxUploadAndShare,
  isDropboxConnected,
} from './dropbox';
import { logAuditEvent } from './firestoreHelpers';
import { trackRead, trackWrite } from './quotaTracker';
import type { BackupMetadataDoc } from '@/src/types/ea';

const BACKUP_ROOT = `${DROPBOX_ROOT}/06_Reportes_y_Exportaciones/Respaldos`;
const LOCAL_LAST_AUTO_ATTEMPT_KEY = 'ea-last-auto-backup-attempt';
const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

interface CollectionSpec {
  name: string;
  scope: 'direct' | 'adminEmails' | 'visibleEmails';
}

export const BACKUP_COLLECTIONS: CollectionSpec[] = [
  { name: 'system_config', scope: 'direct' },
  { name: 'roles', scope: 'direct' },
  { name: 'authorized_users', scope: 'direct' },
  { name: 'team_contacts', scope: 'visibleEmails' },
  { name: 'access_requests', scope: 'adminEmails' },
  { name: 'projects', scope: 'visibleEmails' },
  { name: 'project_photos', scope: 'visibleEmails' },
  { name: 'requisitions', scope: 'visibleEmails' },
  { name: 'purchases', scope: 'visibleEmails' },
  { name: 'accounts_payable', scope: 'visibleEmails' },
  { name: 'workers', scope: 'visibleEmails' },
  { name: 'attendance_records', scope: 'visibleEmails' },
  { name: 'payroll_records', scope: 'visibleEmails' },
  { name: 'inventory_items', scope: 'visibleEmails' },
  { name: 'inventory_movements', scope: 'visibleEmails' },
  { name: 'progress_activities', scope: 'visibleEmails' },
  { name: 'progress_logs', scope: 'visibleEmails' },
  { name: 'tasks', scope: 'visibleEmails' },
  { name: 'notifications', scope: 'visibleEmails' },
  { name: 'clients', scope: 'direct' },
  { name: 'suppliers', scope: 'visibleEmails' },
  { name: 'project_documents', scope: 'visibleEmails' },
  { name: 'audit_logs', scope: 'visibleEmails' },
  { name: 'requisition_counters', scope: 'direct' },
  { name: 'purchase_counters', scope: 'direct' },
  { name: 'payable_counters', scope: 'direct' },
  { name: 'inventory_counters', scope: 'direct' },
  { name: 'progress_counters', scope: 'direct' },
  { name: 'task_counters', scope: 'direct' },
];

let backupRunning = false;

function serializeValue(val: unknown): unknown {
  if (val === null || val === undefined) return val;
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') return val;
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'object') {
    const maybeTs = val as { toDate?: () => Date; seconds?: number; nanoseconds?: number };
    if (typeof maybeTs.toDate === 'function') {
      try {
        return maybeTs.toDate().toISOString();
      } catch {
        return String(val);
      }
    }
    if (Array.isArray(val)) {
      return val.map(serializeValue);
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      out[k] = serializeValue(v);
    }
    return out;
  }
  return String(val);
}

function toCsvCell(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return String(val);
  }
  try {
    return JSON.stringify(val);
  } catch {
    return String(val);
  }
}

function buildCollectionCsv(records: Record<string, unknown>[]): string {
  if (records.length === 0) {
    return buildCsv(['id'], []);
  }
  const keySet = new Set<string>(['id']);
  for (const r of records) {
    for (const k of Object.keys(r)) keySet.add(k);
  }
  const headers = Array.from(keySet);
  const rows = records.map((r) => headers.map((h) => toCsvCell(r[h])));
  return buildCsv(headers, rows);
}

export async function getLastBackupMetadata(): Promise<BackupMetadataDoc | null> {
  const db = getDb();
  const snap = await getDoc(doc(db, 'system_config', 'backup'));
  trackRead(1);
  if (!snap.exists()) return null;
  const d = snap.data();
  return {
    lastBackupAt: String(d.lastBackupAt || ''),
    lastBackupPath: String(d.lastBackupPath || ''),
    lastBackupByEmail: String(d.lastBackupByEmail || ''),
    trigger: d.trigger === 'auto' ? 'auto' : 'manual',
    totalDocuments: Number(d.totalDocuments || 0),
    collectionCounts: (d.collectionCounts as Record<string, number>) || {},
    errors: Array.isArray(d.errors) ? d.errors.map(String) : undefined,
    updatedAt: d.updatedAt,
  };
}

export async function runFullDropboxBackup(params: {
  email: string;
  actorName?: string;
  trigger: 'manual' | 'auto';
  onProgress?: (msg: string) => void;
}): Promise<BackupMetadataDoc> {
  if (backupRunning) {
    throw new Error('Ya hay un respaldo en curso. Espera a que termine.');
  }
  if (!isDropboxConnected()) {
    throw new Error('Dropbox no está conectado.');
  }

  backupRunning = true;
  const emailLower = params.email.trim().toLowerCase();
  const timestamp = buildTimestampFolder();
  const backupFolder = `${BACKUP_ROOT}/${timestamp}`;
  const db = getDb();
  const counts: Record<string, number> = {};
  const errors: string[] = [];
  let totalDocuments = 0;

  try {
    params.onProgress?.('Preparando carpeta de respaldo en Dropbox…');
    await dropboxEnsureFolder(`${DROPBOX_ROOT}/06_Reportes_y_Exportaciones`);
    await dropboxEnsureFolder(BACKUP_ROOT);
    await dropboxEnsureFolder(backupFolder);

    for (let i = 0; i < BACKUP_COLLECTIONS.length; i++) {
      const spec = BACKUP_COLLECTIONS[i];
      params.onProgress?.(
        `Exportando ${spec.name} (${i + 1}/${BACKUP_COLLECTIONS.length})…`,
      );
      try {
        const ref = collection(db, spec.name);
        const snap = await getDocs(ref).catch(async () => {
          if (spec.scope === 'adminEmails') {
            return getDocs(query(ref, where('adminAccessEmails', 'array-contains', emailLower)));
          }
          if (spec.scope === 'visibleEmails') {
            return getDocs(query(ref, where('visibleToEmails', 'array-contains', emailLower)));
          }
          throw new Error(`Sin permiso para leer ${spec.name}`);
        });

        trackRead(snap.size);
        const records = snap.docs.map((d) => ({
          id: d.id,
          ...(serializeValue(d.data()) as Record<string, unknown>),
        }));

        counts[spec.name] = records.length;
        totalDocuments += records.length;

        const jsonContent = JSON.stringify(records, null, 2);
        const csvContent = buildCollectionCsv(records);

        await dropboxUploadAndShare(`${backupFolder}/${spec.name}.json`, jsonContent, 'overwrite', true);
        await dropboxUploadAndShare(`${backupFolder}/${spec.name}.csv`, csvContent, 'overwrite', true);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`${spec.name}: ${msg.slice(0, 140)}`);
      }
    }

    const lastBackupAt = new Date().toISOString();
    const resumen = {
      fecha: lastBackupAt,
      rutaDropbox: backupFolder,
      generadoPor: emailLower,
      nombre: params.actorName || emailLower,
      tipo: params.trigger,
      totalDocumentos: totalDocuments,
      colecciones: counts,
      errores: errors,
    };

    params.onProgress?.('Guardando resumen.json y metadatos…');
    await dropboxUploadAndShare(
      `${backupFolder}/resumen.json`,
      JSON.stringify(resumen, null, 2),
      'overwrite',
      true,
    );

    const meta: BackupMetadataDoc = {
      lastBackupAt,
      lastBackupPath: backupFolder,
      lastBackupByEmail: emailLower,
      trigger: params.trigger,
      totalDocuments,
      collectionCounts: counts,
      ...(errors.length > 0 ? { errors } : {}),
    };

    await setDoc(
      doc(db, 'system_config', 'backup'),
      {
        ...meta,
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
    trackWrite(1);

    await logAuditEvent({
      module: 'RESPALDO',
      action: params.trigger === 'auto' ? 'RESPALDO_AUTOMATICO' : 'RESPALDO_MANUAL',
      entityFolio: timestamp,
      summary: `Respaldo ${params.trigger === 'auto' ? 'automático' : 'manual'} en Dropbox: ${totalDocuments} documentos en ${Object.keys(counts).length} colecciones${errors.length ? ` (${errors.length} avisos)` : ''}.`,
      actorEmail: emailLower,
      actorName: params.actorName,
    });

    return meta;
  } finally {
    backupRunning = false;
  }
}

export async function maybeRunAutoBackup(params: {
  email: string;
  actorName?: string;
  canAdmin: boolean;
  onComplete?: (meta: BackupMetadataDoc) => void;
}): Promise<void> {
  if (!params.canAdmin || !params.email || !isDropboxConnected() || backupRunning) return;

  try {
    const lastAttemptRaw = Number(localStorage.getItem(LOCAL_LAST_AUTO_ATTEMPT_KEY) || '0');
    if (lastAttemptRaw && Date.now() - lastAttemptRaw < 60 * 60 * 1000) {
      return;
    }

    const meta = await getLastBackupMetadata();
    if (meta?.lastBackupAt) {
      const lastTime = new Date(meta.lastBackupAt).getTime();
      if (!Number.isNaN(lastTime) && Date.now() - lastTime < TWENTY_FOUR_HOURS_MS) {
        return;
      }
    }

    localStorage.setItem(LOCAL_LAST_AUTO_ATTEMPT_KEY, String(Date.now()));
    const result = await runFullDropboxBackup({
      email: params.email,
      actorName: params.actorName,
      trigger: 'auto',
    });
    params.onComplete?.(result);
  } catch {
    // Respaldo automático silencioso: no bloquear ni interrumpir la interfaz
  }
}
