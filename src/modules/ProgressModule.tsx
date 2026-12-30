import { useCallback, useEffect, useState } from 'react';
import {
  addDoc,
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { Plus, Upload } from 'lucide-react';
import { useAuth } from '@/src/context/AuthContext';
import { useToast } from '@/src/context/ToastContext';
import { getDb } from '@/src/services/firebase';
import { getCached, invalidateCache, setCached } from '@/src/services/firestoreCache';
import { trackRead, trackWrite } from '@/src/services/quotaTracker';
import {
  extractFirestoreError,
  mergeAdminEmails,
  reserveFolioSequence,
  stripUndefined,
  todayIso,
} from '@/src/services/firestoreHelpers';
import { compressImageToBase64 } from '@/src/services/imageUtils';
import {
  buildProjectFolderPath,
  dropboxEnsureFolder,
  dropboxUploadAndShare,
  isDropboxConnected,
} from '@/src/services/dropbox';
import {
  EmptyState,
  ErrorBanner,
  LoadingRows,
  Modal,
  ModuleHeader,
  StatusText,
  statusToneFor,
} from '@/src/components/ui/Primitives';
import type { ProgressActivityDoc, ProjectDoc } from '@/src/types/ea';

const CACHE_KEY = 'progress:activities';

export function ProgressModule() {
  const { email } = useAuth();
  const { toast } = useToast();
  const [rows, setRows] = useState<ProgressActivityDoc[]>([]);
  const [projects, setProjects] = useState<ProjectDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastLoadedAt, setLastLoadedAt] = useState<number | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({
    projectId: '',
    name: '',
    category: 'Obra gris',
    weightPercent: 10,
    plannedPercent: 0,
    realPercent: 0,
    startDate: todayIso(),
    endDate: todayIso(),
    responsible: '',
  });

  const [logTarget, setLogTarget] = useState<ProgressActivityDoc | null>(null);
  const [newPercent, setNewPercent] = useState(0);
  const [logNotes, setLogNotes] = useState('');
  const [logFile, setLogFile] = useState<File | null>(null);
  const [submittingLog, setSubmittingLog] = useState(false);

  const loadData = useCallback(
    async (force = false) => {
      if (!email) return;
      if (!force) {
        const hit = getCached<ProgressActivityDoc[]>(CACHE_KEY);
        if (hit) {
          setRows(hit.data);
          setLastLoadedAt(hit.fetchedAt);
          setLoading(false);
          return;
        }
      }
      setLoading(true);
      setError(null);
      try {
        const db = getDb();
        const [aSnap, pSnap] = await Promise.all([
          getDocs(
            query(
              collection(db, 'progress_activities'),
              where('visibleToEmails', 'array-contains', email),
              limit(40),
            ),
          ),
          getDocs(
            query(
              collection(db, 'projects'),
              where('visibleToEmails', 'array-contains', email),
              limit(50),
            ),
          ),
        ]);
        trackRead(aSnap.size + pSnap.size);
        const list = aSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ProgressActivityDoc, 'id'>) }))
          .sort((a, b) => String(b.folio || '').localeCompare(String(a.folio || '')));
        setRows(list);
        setProjects(pSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ProjectDoc, 'id'>) })));
        setCached(CACHE_KEY, list);
        setLastLoadedAt(Date.now());
      } catch (err) {
        setError(extractFirestoreError(err));
      } finally {
        setLoading(false);
      }
    },
    [email],
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const db = getDb();
      const [folio] = await reserveFolioSequence('progress_counters', 'AVN', 1);
      const proj = projects.find((p) => p.id === form.projectId);
      await addDoc(
        collection(db, 'progress_activities'),
        stripUndefined({
          folio,
          projectId: proj?.id || '',
          projectName: proj?.name || 'General',
          name: form.name.trim(),
          category: form.category.trim(),
          weightPercent: Math.min(100, Math.max(0, Number(form.weightPercent || 0))),
          plannedPercent: Math.min(100, Math.max(0, Number(form.plannedPercent || 0))),
          realPercent: Math.min(100, Math.max(0, Number(form.realPercent || 0))),
          startDate: form.startDate,
          endDate: form.endDate,
          responsible: form.responsible.trim(),
          status:
            Number(form.realPercent) >= 100
              ? 'COMPLETADA'
              : Number(form.realPercent) > 0
                ? 'EN_PROCESO'
                : 'PENDIENTE',
          visibleToEmails: mergeAdminEmails([email, ...(proj?.memberEmails || [])]),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
      trackWrite(1);
      invalidateCache(CACHE_KEY);
      setCreateOpen(false);
      toast(`Partida ${folio} creada.`, 'success');
      await loadData(true);
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    }
  };

  const handleReportLog = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!logTarget) return;
    setSubmittingLog(true);
    try {
      const db = getDb();
      let thumbnailBase64 = '';
      let photoDropboxUrl = '';
      if (logFile) {
        thumbnailBase64 = await compressImageToBase64(logFile, 0.65);
        if (isDropboxConnected()) {
          const proj = projects.find((p) => p.id === logTarget.projectId);
          const baseFolder =
            proj?.dropboxPath ||
            buildProjectFolderPath(proj?.code || 'OBRA', logTarget.projectName);
          const folder = `${baseFolder}/03_Avances_y_Fotos`.slice(0, 120);
          await dropboxEnsureFolder(folder);
          const up = await dropboxUploadAndShare(
            `${folder}/${logTarget.folio}_${Date.now()}_${logFile.name.replace(/\s+/g, '_')}`,
            logFile,
            'add',
          );
          photoDropboxUrl = up.url;
        }
      }

      const clamped = Math.min(100, Math.max(0, Number(newPercent || 0)));
      await addDoc(
        collection(db, 'progress_logs'),
        stripUndefined({
          activityId: logTarget.id,
          activityFolio: logTarget.folio,
          projectId: logTarget.projectId,
          projectName: logTarget.projectName,
          logDate: todayIso(),
          newPercent: clamped,
          notes: logNotes.trim(),
          ...(thumbnailBase64 ? { thumbnailBase64 } : {}),
          ...(photoDropboxUrl ? { photoDropboxUrl } : {}),
          reportedByEmail: email,
          visibleToEmails: mergeAdminEmails([email]),
          createdAt: serverTimestamp(),
        }),
      );
      await setDoc(
        doc(db, 'progress_activities', logTarget.id),
        {
          realPercent: clamped,
          status: clamped >= 100 ? 'COMPLETADA' : clamped > 0 ? 'EN_PROCESO' : 'PENDIENTE',
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
      trackWrite(2);
      invalidateCache(CACHE_KEY);
      setLogTarget(null);
      setLogFile(null);
      setLogNotes('');
      toast(`Avance reportado (${clamped}%).`, 'success');
      await loadData(true);
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    } finally {
      setSubmittingLog(false);
    }
  };

  return (
    <div className="space-y-6">
      <ModuleHeader
        title="Avances de Obra"
        description="Partidas ponderadas AVN-XXXX con comparativa programado vs real y reportes fotográficos."
        lastLoadedAt={lastLoadedAt}
        onRefresh={() => loadData(true)}
        refreshing={loading}
        actions={
          <button
            type="button"
            onClick={() => {
              setForm({
                projectId: projects[0]?.id || '',
                name: '',
                category: 'Obra gris',
                weightPercent: 10,
                plannedPercent: 0,
                realPercent: 0,
                startDate: todayIso(),
                endDate: todayIso(),
                responsible: '',
              });
              setCreateOpen(true);
            }}
            className="ea-btn-primary"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Nueva partida</span>
          </button>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => loadData(true)} />}

      {loading ? (
        <LoadingRows cols={6} rows={5} />
      ) : rows.length === 0 ? (
        <EmptyState
          title="Sin partidas de avance"
          description="Crea partidas ponderadas AVN-XXXX para comparar el avance físico real contra el programado."
        />
      ) : (
        <div className="ea-card overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr>
                <th className="ea-th">Folio</th>
                <th className="ea-th">Partida / Obra</th>
                <th className="ea-th text-right">Peso</th>
                <th className="ea-th w-52">Programado vs Real</th>
                <th className="ea-th">Estatus</th>
                <th className="ea-th text-right">Reportar</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((act) => (
                <tr key={act.id} className="hover:bg-[#F7F7F7] dark:hover:bg-[#242424]">
                  <td className="ea-td font-mono text-[#1A1A1A] dark:text-[#E5E5E5]">
                    {act.folio}
                  </td>
                  <td className="ea-td">
                    <div className="font-semibold">{act.name}</div>
                    <div className="text-[11px] text-[#7A7A7A] dark:text-[#8A8A8A]">
                      {act.projectName} · {act.category}
                    </div>
                  </td>
                  <td className="ea-td text-right font-mono tabular-nums">{act.weightPercent}%</td>
                  <td className="ea-td">
                    <div className="space-y-1">
                      <div className="flex justify-between text-[10px] font-mono">
                        <span>P: {act.plannedPercent}%</span>
                        <span>R: {act.realPercent}%</span>
                      </div>
                      <div className="h-1.5 bg-[#EAEAEA] dark:bg-[#2E2E2E] relative">
                        <div
                          className="absolute inset-y-0 left-0 bg-[#8A8A8A]/45"
                          style={{ width: `${Math.min(100, act.plannedPercent)}%` }}
                        />
                        <div
                          className="absolute inset-y-0 left-0 bg-[#1A1A1A] dark:bg-[#F2F2F2]"
                          style={{ width: `${Math.min(100, act.realPercent)}%` }}
                        />
                      </div>
                    </div>
                  </td>
                  <td className="ea-td">
                    <StatusText label={act.status} tone={statusToneFor(act.status)} />
                  </td>
                  <td className="ea-td text-right">
                    <button
                      type="button"
                      onClick={() => {
                        setLogTarget(act);
                        setNewPercent(act.realPercent);
                      }}
                      className="ea-btn-secondary !px-2.5 !py-1.5"
                    >
                      Reportar
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={createOpen} title="Nueva partida de avance" onClose={() => setCreateOpen(false)}>
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="ea-label">Obra</label>
              <select
                className="ea-input"
                value={form.projectId}
                onChange={(e) => setForm({ ...form, projectId: e.target.value })}
                required
              >
                <option value="">Selecciona…</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} · {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="ea-label">Categoría</label>
              <input
                className="ea-input"
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
              />
            </div>
            <div className="sm:col-span-2">
              <label className="ea-label">Nombre de la partida</label>
              <input
                className="ea-input"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                required
              />
            </div>
            <div>
              <label className="ea-label">Peso (%)</label>
              <input
                type="number"
                min={0}
                max={100}
                className="ea-input font-mono"
                value={form.weightPercent}
                onChange={(e) => setForm({ ...form, weightPercent: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="ea-label">Avance programado (%)</label>
              <input
                type="number"
                min={0}
                max={100}
                className="ea-input font-mono"
                value={form.plannedPercent}
                onChange={(e) => setForm({ ...form, plannedPercent: Number(e.target.value) })}
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCreateOpen(false)} className="ea-btn-secondary">
              Cancelar
            </button>
            <button type="submit" className="ea-btn-primary">
              Generar folio AVN
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(logTarget)}
        title={`Reportar avance · ${logTarget?.folio || ''}`}
        subtitle={logTarget?.name}
        onClose={() => setLogTarget(null)}
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleReportLog} className="space-y-4">
          <div>
            <label className="ea-label">Nuevo porcentaje real (0 – 100%)</label>
            <input
              type="number"
              min={0}
              max={100}
              className="ea-input font-mono"
              value={newPercent}
              onChange={(e) => setNewPercent(Number(e.target.value))}
              required
            />
          </div>
          <div>
            <label className="ea-label">Notas de campo</label>
            <textarea
              className="ea-input min-h-[70px]"
              value={logNotes}
              onChange={(e) => setLogNotes(e.target.value)}
            />
          </div>
          <div>
            <label className="ea-label">Evidencia fotográfica (opcional)</label>
            <label className="ea-btn-secondary cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              <span>{logFile ? logFile.name : 'Adjuntar foto'}</span>
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => setLogFile(e.target.files?.[0] || null)}
              />
            </label>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setLogTarget(null)} className="ea-btn-secondary">
              Cancelar
            </button>
            <button type="submit" disabled={submittingLog} className="ea-btn-primary">
              {submittingLog ? 'Guardando…' : 'Registrar reporte'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
