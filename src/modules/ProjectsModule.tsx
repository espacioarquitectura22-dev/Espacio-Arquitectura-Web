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
  startAfter,
  where,
  type QueryDocumentSnapshot,
  type DocumentData,
} from 'firebase/firestore';
import { Plus, Image as ImageIcon, Edit3, Upload } from 'lucide-react';
import { useAuth } from '@/src/context/AuthContext';
import { useToast } from '@/src/context/ToastContext';
import { getDb } from '@/src/services/firebase';
import { getCached, invalidateCache, setCached } from '@/src/services/firestoreCache';
import { trackRead, trackWrite } from '@/src/services/quotaTracker';
import {
  extractFirestoreError,
  formatMxn,
  logAuditEvent,
  mergeAdminEmails,
  stripUndefined,
  todayIso,
} from '@/src/services/firestoreHelpers';
import { compressImageToBase64, estimateBase64Kb } from '@/src/services/imageUtils';
import {
  buildProjectFolderPath,
  dropboxEnsureFolder,
  dropboxUploadAndShare,
  ensureProjectFolders,
  isDropboxConnected,
} from '@/src/services/dropbox';
import {
  EmptyState,
  ErrorBanner,
  LoadingRows,
  LoadMoreBar,
  Modal,
  ModuleHeader,
  StatusText,
  statusToneFor,
} from '@/src/components/ui/Primitives';
import type {
  ProjectDoc,
  ProjectPhotoDoc,
  ProjectSector,
  ProjectStatus,
} from '@/src/types/ea';

const PAGE_SIZE = 30;
const CACHE_KEY = 'projects:list';

const EMPTY_PROJECT: Omit<ProjectDoc, 'id' | 'visibleToEmails'> = {
  code: '',
  name: '',
  client: '',
  location: '',
  sector: 'RESIDENCIAL',
  managerName: '',
  startDate: todayIso(),
  estimatedEndDate: todayIso(),
  status: 'EN_EJECUCION',
  description: '',
  budgetMxn: 0,
  spentMxn: 0,
  plannedProgress: 0,
  realProgress: 0,
  coverPhotoBase64: '',
  dropboxPath: '',
  memberEmails: [],
};

export function ProjectsModule() {
  const { email, userDoc } = useAuth();
  const { toast } = useToast();
  const [projects, setProjects] = useState<ProjectDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastDoc, setLastDoc] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [lastLoadedAt, setLastLoadedAt] = useState<number | null>(null);

  const [statusFilter, setStatusFilter] = useState<'ALL' | ProjectStatus>('ALL');
  const [search, setSearch] = useState('');

  // Modal de obra
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_PROJECT);
  const [memberEmailsText, setMemberEmailsText] = useState('');
  const [saving, setSaving] = useState(false);

  // Galería
  const [galleryProject, setGalleryProject] = useState<ProjectDoc | null>(null);
  const [photos, setPhotos] = useState<ProjectPhotoDoc[]>([]);
  const [loadingPhotos, setLoadingPhotos] = useState(false);
  const [photoCaption, setPhotoCaption] = useState('');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  const fetchProjects = useCallback(
    async (mode: 'init' | 'force' | 'more') => {
      if (!email) return;
      if (mode === 'init') {
        const hit = getCached<ProjectDoc[]>(CACHE_KEY);
        if (hit) {
          setProjects(hit.data);
          setLastLoadedAt(hit.fetchedAt);
          setLoading(false);
          return;
        }
      }
      if (mode === 'more') setLoadingMore(true);
      else setLoading(true);
      setError(null);

      try {
        const db = getDb();
        const constraints = [
          where('visibleToEmails', 'array-contains', email),
          limit(PAGE_SIZE),
        ];
        const q =
          mode === 'more' && lastDoc
            ? query(collection(db, 'projects'), ...constraints, startAfter(lastDoc))
            : query(collection(db, 'projects'), ...constraints);

        const snap = await getDocs(q);
        trackRead(snap.size);
        const rows = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ProjectDoc, 'id'>),
        }));

        const merged = mode === 'more' ? [...projects, ...rows] : rows;
        setProjects(merged);
        setLastDoc(snap.docs[snap.docs.length - 1] || null);
        setHasMore(snap.size === PAGE_SIZE);
        setCached(CACHE_KEY, merged);
        setLastLoadedAt(Date.now());
      } catch (err) {
        setError(extractFirestoreError(err));
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [email, lastDoc, projects],
  );

  useEffect(() => {
    void fetchProjects('init');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [email]);

  const openCreate = () => {
    setEditingId(null);
    setForm({ ...EMPTY_PROJECT, startDate: todayIso(), estimatedEndDate: todayIso() });
    setMemberEmailsText(email);
    setModalOpen(true);
  };

  const openEdit = (p: ProjectDoc) => {
    setEditingId(p.id);
    setForm({
      code: p.code || '',
      name: p.name || '',
      client: p.client || '',
      location: p.location || '',
      sector: p.sector || 'RESIDENCIAL',
      managerName: p.managerName || '',
      startDate: p.startDate || todayIso(),
      estimatedEndDate: p.estimatedEndDate || todayIso(),
      status: p.status || 'EN_EJECUCION',
      description: p.description || '',
      budgetMxn: Number(p.budgetMxn || 0),
      spentMxn: Number(p.spentMxn || 0),
      plannedProgress: Number(p.plannedProgress || 0),
      realProgress: Number(p.realProgress || 0),
      coverPhotoBase64: p.coverPhotoBase64 || '',
      dropboxPath: p.dropboxPath || '',
      memberEmails: p.memberEmails || [],
    });
    setMemberEmailsText((p.memberEmails || []).join(', '));
    setModalOpen(true);
  };

  const handleCoverUpload = async (file: File | undefined) => {
    if (!file) return;
    try {
      const compressed = await compressImageToBase64(file, 0.65);
      setForm((prev) => ({ ...prev, coverPhotoBase64: compressed }));
      toast(`Portada comprimida (${estimateBase64Kb(compressed)} KB).`, 'success');
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const db = getDb();
      const memberEmails = Array.from(
        new Set(
          memberEmailsText
            .split(/[\s,;]+/)
            .map((m) => m.trim().toLowerCase())
            .filter((m) => m.includes('@')),
        ),
      );
      const visibleToEmails = mergeAdminEmails([...memberEmails, email]);

      const cleanCode = form.code.trim().toUpperCase();
      const cleanName = form.name.trim();
      let dropboxPath = form.dropboxPath || '';
      if ((!editingId || !dropboxPath) && isDropboxConnected()) {
        try {
          dropboxPath = await ensureProjectFolders(cleanCode, cleanName);
        } catch (dbxErr) {
          toast(`Obra guardada, pero no se pudieron crear carpetas en Dropbox: ${extractFirestoreError(dbxErr)}`, 'info');
        }
      }

      const payload = stripUndefined({
        code: cleanCode,
        name: cleanName,
        client: form.client.trim(),
        location: form.location.trim(),
        sector: form.sector,
        managerName: form.managerName.trim(),
        startDate: form.startDate,
        estimatedEndDate: form.estimatedEndDate,
        status: form.status,
        description: form.description.trim(),
        budgetMxn: Math.max(0, Number(form.budgetMxn || 0)),
        spentMxn: Math.max(0, Number(form.spentMxn || 0)),
        plannedProgress: Math.min(100, Math.max(0, Number(form.plannedProgress || 0))),
        realProgress: Math.min(100, Math.max(0, Number(form.realProgress || 0))),
        ...(form.coverPhotoBase64 ? { coverPhotoBase64: form.coverPhotoBase64 } : {}),
        ...(dropboxPath ? { dropboxPath } : {}),
        memberEmails,
        visibleToEmails,
        ...(editingId ? {} : { createdAt: serverTimestamp() }),
        updatedAt: serverTimestamp(),
      });

      if (editingId) {
        await setDoc(doc(db, 'projects', editingId), payload, { merge: true });
      } else {
        await addDoc(collection(db, 'projects'), payload);
      }
      trackWrite(1);
      await logAuditEvent({
        module: 'OBRAS',
        action: editingId ? 'EDITAR_OBRA' : 'CREAR_OBRA',
        entityFolio: form.code.trim().toUpperCase(),
        summary: `${editingId ? 'Obra actualizada' : 'Obra creada'}: ${form.name.trim()}`,
        actorEmail: email,
        actorName: userDoc?.fullName,
        visibleToEmails,
      });

      invalidateCache(CACHE_KEY);
      invalidateCache('dashboard:');
      setModalOpen(false);
      toast(`Obra ${form.code.trim().toUpperCase()} guardada.`, 'success');
      await fetchProjects('force');
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const openGallery = async (proj: ProjectDoc) => {
    setGalleryProject(proj);
    setPhotos([]);
    setLoadingPhotos(true);
    try {
      const db = getDb();
      const snap = await getDocs(
        query(
          collection(db, 'project_photos'),
          where('visibleToEmails', 'array-contains', email),
          where('projectId', '==', proj.id),
          limit(30),
        ),
      );
      trackRead(snap.size);
      setPhotos(
        snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ProjectPhotoDoc, 'id'>) })),
      );
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    } finally {
      setLoadingPhotos(false);
    }
  };

  const handleUploadGalleryPhoto = async (file: File | undefined) => {
    if (!file || !galleryProject) return;
    setUploadingPhoto(true);
    try {
      const thumbnailBase64 = await compressImageToBase64(file, 0.65);
      const baseFolder =
        galleryProject.dropboxPath ||
        buildProjectFolderPath(galleryProject.code, galleryProject.name);
      const folderPath = `${baseFolder}/03_Avances_y_Fotos`.slice(0, 120);
      let dropboxUrl = '';
      let dropboxPath = '';
      if (isDropboxConnected()) {
        await dropboxEnsureFolder(folderPath);
        const up = await dropboxUploadAndShare(
          `${folderPath}/${Date.now()}_${file.name.replace(/\s+/g, '_')}`,
          file,
          'add',
        );
        dropboxUrl = up.url;
        dropboxPath = up.path;
      }

      const db = getDb();
      const docData = stripUndefined({
        projectId: galleryProject.id,
        projectCode: galleryProject.code,
        projectName: galleryProject.name,
        caption: photoCaption.trim() || file.name,
        category: 'FOTOGRAFIAS',
        folderPath: folderPath.slice(0, 120),
        thumbnailBase64,
        ...(dropboxUrl ? { dropboxUrl, dropboxPath } : {}),
        uploadedByEmail: email,
        uploadedByName: userDoc?.fullName || email,
        visibleToEmails: mergeAdminEmails([...(galleryProject.memberEmails || []), email]),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      const added = await addDoc(collection(db, 'project_photos'), docData);
      trackWrite(1);
      setPhotos((prev) => [{ id: added.id, ...(docData as unknown as Omit<ProjectPhotoDoc, 'id'>) }, ...prev]);
      setPhotoCaption('');
      toast(
        dropboxUrl
          ? 'Original guardado en Dropbox y miniatura en Firestore.'
          : 'Miniatura guardada en Firestore (conecta Dropbox para respaldar originales).',
        'success',
      );
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const filtered = projects.filter((p) => {
    if (statusFilter !== 'ALL' && p.status !== statusFilter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return (
        String(p.name).toLowerCase().includes(q) ||
        String(p.code).toLowerCase().includes(q) ||
        String(p.client).toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="space-y-6">
      <ModuleHeader
        title="Proyectos y Obras"
        description="Edición completa de obras activas y cerradas, presupuestos, avance físico y galería con respaldo original en Dropbox."
        lastLoadedAt={lastLoadedAt}
        onRefresh={() => fetchProjects('force')}
        refreshing={loading}
        actions={
          <button type="button" onClick={openCreate} className="ea-btn-primary">
            <Plus className="w-3.5 h-3.5" />
            <span>Nueva obra</span>
          </button>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => fetchProjects('force')} />}

      <div className="flex flex-col sm:flex-row gap-3">
        <input
          className="ea-input sm:max-w-xs"
          placeholder="Buscar por código, obra o cliente…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          className="ea-input sm:w-48"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'ALL' | ProjectStatus)}
        >
          <option value="ALL">Todos los estatus</option>
          <option value="EN_EJECUCION">En ejecución</option>
          <option value="PLANEACION">Planeación</option>
          <option value="MANTENIMIENTO">Mantenimiento</option>
          <option value="CERRADO">Cerrado</option>
        </select>
      </div>

      {loading ? (
        <LoadingRows cols={6} rows={5} />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No se encontraron obras"
          description="Crea una nueva obra para iniciar el seguimiento presupuestal, requisiciones y galería."
          action={
            <button type="button" onClick={openCreate} className="ea-btn-accent">
              Crear primera obra
            </button>
          }
        />
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {filtered.map((p) => (
              <article key={p.id} className="ea-card flex flex-col overflow-hidden">
                <div className="h-36 bg-[#EAEAEA] dark:bg-[#242424] relative overflow-hidden">
                  {p.coverPhotoBase64 ? (
                    <img
                      src={p.coverPhotoBase64}
                      alt={p.name}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-[11px] font-mono text-[#7A7A7A] dark:text-[#8A8A8A]">
                      {p.code} · {p.sector}
                    </div>
                  )}
                </div>
                <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                  <div>
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-mono text-[#1A1A1A] dark:text-[#E5E5E5]">
                        {p.code} · {p.sector}
                      </span>
                      <StatusText label={p.status} tone={statusToneFor(p.status)} />
                    </div>
                    <h3 className="font-display text-xl font-semibold mt-1 leading-snug">
                      {p.name}
                    </h3>
                    <p className="text-xs text-[#666666] dark:text-[#A3A3A3] mt-0.5 truncate">
                      {p.client} · {p.location}
                    </p>
                  </div>

                  <div className="space-y-2 pt-2 border-t border-[#EAEAEA] dark:border-[#2A2A2A]">
                    <div className="flex items-center justify-between text-[11px] font-mono">
                      <span className="text-[#666666] dark:text-[#A3A3A3]">Avance real / prog.</span>
                      <span>
                        {Number(p.realProgress || 0)}% / {Number(p.plannedProgress || 0)}%
                      </span>
                    </div>
                    <div className="h-1.5 bg-[#EAEAEA] dark:bg-[#2E2E2E] overflow-hidden">
                      <div
                        className="h-full bg-[#1A1A1A] dark:bg-[#F2F2F2]"
                        style={{ width: `${Math.min(100, Math.max(0, Number(p.realProgress || 0)))}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11px] font-mono">
                      <span className="text-[#666666] dark:text-[#A3A3A3]">Presupuesto</span>
                      <span>{formatMxn(p.budgetMxn)}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => openEdit(p)}
                      className="ea-btn-secondary flex-1"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Editar</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openGallery(p)}
                      className="ea-btn-secondary flex-1"
                    >
                      <ImageIcon className="w-3.5 h-3.5" />
                      <span>Galería</span>
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
          <LoadMoreBar
            count={projects.length}
            hasMore={hasMore}
            loading={loadingMore}
            onLoadMore={() => fetchProjects('more')}
          />
        </>
      )}

      {/* Modal Crear/Editar Obra */}
      <Modal
        open={modalOpen}
        title={editingId ? `Editar obra ${form.code}` : 'Nueva obra'}
        subtitle="La portada se comprime automáticamente a JPEG 640px (<100 KB) antes de guardarse en Firestore."
        onClose={() => setModalOpen(false)}
        maxWidth="max-w-3xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="ea-label">Código</label>
              <input
                className="ea-input font-mono uppercase"
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
                placeholder="EA-001"
                required
              />
            </div>
            <div className="sm:col-span-2">
              <label className="ea-label">Nombre de la obra</label>
              <input
                className="ea-input"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                required
              />
            </div>
            <div>
              <label className="ea-label">Cliente</label>
              <input
                className="ea-input"
                value={form.client}
                onChange={(e) => setForm({ ...form, client: e.target.value })}
                required
              />
            </div>
            <div>
              <label className="ea-label">Ubicación</label>
              <input
                className="ea-input"
                value={form.location}
                onChange={(e) => setForm({ ...form, location: e.target.value })}
              />
            </div>
            <div>
              <label className="ea-label">Sector</label>
              <select
                className="ea-input"
                value={form.sector}
                onChange={(e) => setForm({ ...form, sector: e.target.value as ProjectSector })}
              >
                <option value="HOTELERO">HOTELERO</option>
                <option value="RESIDENCIAL">RESIDENCIAL</option>
                <option value="COMERCIAL">COMERCIAL</option>
              </select>
            </div>
            <div>
              <label className="ea-label">Residente / Responsable</label>
              <input
                className="ea-input"
                value={form.managerName}
                onChange={(e) => setForm({ ...form, managerName: e.target.value })}
              />
            </div>
            <div>
              <label className="ea-label">Fecha inicio</label>
              <input
                type="date"
                className="ea-input font-mono"
                value={form.startDate}
                onChange={(e) => setForm({ ...form, startDate: e.target.value })}
              />
            </div>
            <div>
              <label className="ea-label">Fin estimado</label>
              <input
                type="date"
                className="ea-input font-mono"
                value={form.estimatedEndDate}
                onChange={(e) => setForm({ ...form, estimatedEndDate: e.target.value })}
              />
            </div>
            <div>
              <label className="ea-label">Estatus</label>
              <select
                className="ea-input"
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as ProjectStatus })}
              >
                <option value="EN_EJECUCION">EN_EJECUCION</option>
                <option value="PLANEACION">PLANEACION</option>
                <option value="MANTENIMIENTO">MANTENIMIENTO</option>
                <option value="CERRADO">CERRADO</option>
              </select>
            </div>
            <div>
              <label className="ea-label">Presupuesto MXN</label>
              <input
                type="number"
                step="0.01"
                className="ea-input font-mono"
                value={form.budgetMxn}
                onChange={(e) => setForm({ ...form, budgetMxn: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="ea-label">Ejercido MXN</label>
              <input
                type="number"
                step="0.01"
                className="ea-input font-mono"
                value={form.spentMxn}
                onChange={(e) => setForm({ ...form, spentMxn: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="ea-label">Avance programado (%)</label>
              <input
                type="number"
                min={0}
                max={100}
                className="ea-input font-mono"
                value={form.plannedProgress}
                onChange={(e) => setForm({ ...form, plannedProgress: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="ea-label">Avance real (%)</label>
              <input
                type="number"
                min={0}
                max={100}
                className="ea-input font-mono"
                value={form.realProgress}
                onChange={(e) => setForm({ ...form, realProgress: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="ea-label">Portada (comprimida)</label>
              <label className="ea-btn-secondary w-full cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>Seleccionar imagen</span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => void handleCoverUpload(e.target.files?.[0])}
                />
              </label>
            </div>
          </div>

          {form.coverPhotoBase64 && (
            <div className="flex items-center gap-3">
              <img
                src={form.coverPhotoBase64}
                alt="Vista previa portada"
                className="w-28 h-16 object-cover border border-[#DCDCDC] dark:border-[#2E2E2E]"
              />
              <span className="text-[11px] font-mono text-[#666666] dark:text-[#A3A3A3]">
                {estimateBase64Kb(form.coverPhotoBase64)} KB listos para Firestore
              </span>
            </div>
          )}

          <div>
            <label className="ea-label">Correos con acceso a la obra (separados por coma)</label>
            <input
              className="ea-input font-mono text-xs"
              value={memberEmailsText}
              onChange={(e) => setMemberEmailsText(e.target.value)}
              placeholder="residente@correo.com, compras@correo.com"
            />
          </div>

          <div>
            <label className="ea-label">Descripción</label>
            <textarea
              className="ea-input min-h-[70px]"
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
          </div>

          {form.dropboxPath && (
            <div className="text-[11px] font-mono text-[#666666] dark:text-[#A3A3A3] bg-[#F7F7F7] dark:bg-[#141414] border border-[#E5E5E5] dark:border-[#2A2A2A] px-3 py-2 break-all">
              Dropbox: {form.dropboxPath}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="ea-btn-secondary">
              Cancelar
            </button>
            <button type="submit" disabled={saving} className="ea-btn-primary">
              {saving ? 'Guardando…' : 'Guardar obra'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Galería Fotográfica */}
      <Modal
        open={Boolean(galleryProject)}
        title={`Galería · ${galleryProject?.name || ''}`}
        subtitle="La miniatura se guarda comprimida en Firestore y la fotografía original se respalda en Dropbox si está conectado."
        onClose={() => setGalleryProject(null)}
        maxWidth="max-w-4xl"
      >
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              className="ea-input flex-1"
              placeholder="Pie de foto o referencia (ej. Colado losa nivel 2)…"
              value={photoCaption}
              onChange={(e) => setPhotoCaption(e.target.value)}
            />
            <label className="ea-btn-accent cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              <span>{uploadingPhoto ? 'Subiendo…' : 'Subir fotografía'}</span>
              <input
                type="file"
                accept="image/*"
                className="hidden"
                disabled={uploadingPhoto}
                onChange={(e) => void handleUploadGalleryPhoto(e.target.files?.[0])}
              />
            </label>
          </div>

          {loadingPhotos ? (
            <LoadingRows cols={3} rows={3} />
          ) : photos.length === 0 ? (
            <EmptyState
              title="Galería vacía"
              description="Sube la primera evidencia fotográfica de esta obra."
            />
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {photos.map((ph) => (
                <div key={ph.id} className="ea-card overflow-hidden">
                  <div className="h-36 bg-[#EAEAEA] dark:bg-[#242424]">
                    {ph.thumbnailBase64 ? (
                      <img
                        src={ph.thumbnailBase64}
                        alt={ph.caption}
                        className="w-full h-full object-cover"
                      />
                    ) : null}
                  </div>
                  <div className="p-2.5">
                    <p className="text-xs font-medium truncate">{ph.caption}</p>
                    <p className="text-[10px] font-mono text-[#7A7A7A] dark:text-[#8A8A8A] truncate mt-0.5">
                      {ph.folderPath}
                    </p>
                    {ph.dropboxUrl && (
                      <a
                        href={ph.dropboxUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-block text-[11px] text-[#1A1A1A] dark:text-[#E5E5E5] hover:underline mt-1"
                      >
                        Abrir original en Dropbox
                      </a>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
