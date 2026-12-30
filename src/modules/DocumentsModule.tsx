import { useCallback, useEffect, useState } from 'react';
import {
  addDoc,
  collection,
  getDocs,
  limit,
  query,
  serverTimestamp,
  where,
} from 'firebase/firestore';
import { Upload, ExternalLink } from 'lucide-react';
import { useAuth } from '@/src/context/AuthContext';
import { useToast } from '@/src/context/ToastContext';
import { getDb } from '@/src/services/firebase';
import { trackRead, trackWrite } from '@/src/services/quotaTracker';
import {
  extractFirestoreError,
  mergeAdminEmails,
  stripUndefined,
} from '@/src/services/firestoreHelpers';
import {
  buildProjectFolderPath,
  DROPBOX_DOCUMENT_MAP,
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
} from '@/src/components/ui/Primitives';
import type { DocumentCategory, ProjectDoc, ProjectDocumentDoc } from '@/src/types/ea';

const CATEGORIES: DocumentCategory[] = [
  'PLANOS',
  'CONTRATOS',
  'PRESUPUESTOS',
  'FACTURAS',
  'COMPROBANTES',
  'REPORTES',
  'FOTOGRAFIAS',
  'ESTIMACIONES',
  'ADMINISTRACION',
];

export function DocumentsModule() {
  const { email } = useAuth();
  const { toast } = useToast();
  const [docs, setDocs] = useState<ProjectDocumentDoc[]>([]);
  const [projects, setProjects] = useState<ProjectDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | DocumentCategory>('ALL');

  const [modalOpen, setModalOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [form, setForm] = useState({
    projectId: '',
    title: '',
    category: 'PLANOS' as DocumentCategory,
    manualUrl: '',
    notes: '',
  });

  const loadAll = useCallback(async () => {
    if (!email) return;
    setLoading(true);
    setError(null);
    try {
      const db = getDb();
      const [dS, pS] = await Promise.all([
        getDocs(
          query(
            collection(db, 'project_documents'),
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
      trackRead(dS.size + pS.size);
      setDocs(dS.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ProjectDocumentDoc, 'id'>) })));
      setProjects(pS.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ProjectDoc, 'id'>) })));
    } catch (err) {
      setError(extractFirestoreError(err));
    } finally {
      setLoading(false);
    }
  }, [email]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    const proj = projects.find((p) => p.id === form.projectId);
    if (!file && !form.manualUrl.trim()) {
      toast('Selecciona un archivo para Dropbox o pega un enlace existente.', 'error');
      return;
    }
    setUploading(true);
    try {
      let dropboxUrl = form.manualUrl.trim();
      let dropboxPath = '';
      let fileName = form.title.trim();

      if (file) {
        if (!isDropboxConnected()) {
          throw new Error('Conecta tu cuenta de Dropbox para subir documentos pesados.');
        }
        const subfolder = DROPBOX_DOCUMENT_MAP[form.category] || '05_Planos_y_Documentos';
        const baseFolder =
          proj?.dropboxPath ||
          buildProjectFolderPath(proj?.code || 'OFICINA', proj?.name || 'General');
        const folderPath = `${baseFolder}/${subfolder}`.slice(0, 140);
        await dropboxEnsureFolder(folderPath);
        const targetPath = `${folderPath}/${Date.now()}_${file.name.replace(/\s+/g, '_')}`;
        const up = await dropboxUploadAndShare(targetPath, file, 'add');
        dropboxUrl = up.url;
        dropboxPath = up.path;
        fileName = file.name;
      }

      await addDoc(
        collection(getDb(), 'project_documents'),
        stripUndefined({
          projectId: proj?.id || '',
          projectName: proj?.name || 'Oficina General',
          title: form.title.trim() || fileName,
          category: form.category,
          dropboxUrl,
          dropboxPath,
          fileName,
          fileSizeBytes: file?.size,
          mimeType: file?.type,
          uploadedByEmail: email,
          notes: form.notes.trim(),
          visibleToEmails: mergeAdminEmails([email, ...(proj?.memberEmails || [])]),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
      trackWrite(1);
      setModalOpen(false);
      setFile(null);
      toast('Documento registrado en el centro documental.', 'success');
      await loadAll();
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    } finally {
      setUploading(false);
    }
  };

  const filtered = docs.filter((d) =>
    categoryFilter === 'ALL' ? true : d.category === categoryFilter,
  );

  return (
    <div className="space-y-6">
      <ModuleHeader
        title="Centro Documental"
        description="Almacenamiento pesado en Dropbox gratuito (planos PDF, contratos, XML, estimaciones). Firestore guarda solo metadata y enlace."
        onRefresh={loadAll}
        refreshing={loading}
        actions={
          <button
            type="button"
            onClick={() => {
              setForm({
                projectId: projects[0]?.id || '',
                title: '',
                category: 'PLANOS',
                manualUrl: '',
                notes: '',
              });
              setFile(null);
              setModalOpen(true);
            }}
            className="ea-btn-primary"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Subir documento</span>
          </button>
        }
      />

      {error && <ErrorBanner message={error} onRetry={loadAll} />}

      <select
        className="ea-input sm:w-60"
        value={categoryFilter}
        onChange={(e) => setCategoryFilter(e.target.value as 'ALL' | DocumentCategory)}
      >
        <option value="ALL">Todas las categorías</option>
        {CATEGORIES.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </select>

      {loading ? (
        <LoadingRows cols={5} rows={4} />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="Sin documentos registrados"
          description="Sube planos, contratos o facturas directamente a la estructura de carpetas de Dropbox."
        />
      ) : (
        <div className="ea-card overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr>
                <th className="ea-th">Documento</th>
                <th className="ea-th">Obra</th>
                <th className="ea-th">Categoría</th>
                <th className="ea-th">Subido por</th>
                <th className="ea-th text-right">Enlace</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((d) => (
                <tr key={d.id}>
                  <td className="ea-td">
                    <div className="font-semibold">{d.title}</div>
                    <div className="font-mono text-[10px] text-[#7A7A7A]">{d.fileName}</div>
                  </td>
                  <td className="ea-td">{d.projectName}</td>
                  <td className="ea-td font-mono text-[11px]">{d.category}</td>
                  <td className="ea-td text-xs">{d.uploadedByEmail}</td>
                  <td className="ea-td text-right">
                    {d.dropboxUrl && (
                      <a
                        href={d.dropboxUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="ea-btn-secondary !px-2.5 !py-1.5 inline-flex"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Abrir</span>
                      </a>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={modalOpen} title="Subir documento a Dropbox" onClose={() => setModalOpen(false)}>
        <form onSubmit={handleUpload} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="ea-label">Obra</label>
              <select
                className="ea-input"
                value={form.projectId}
                onChange={(e) => setForm({ ...form, projectId: e.target.value })}
              >
                <option value="">Oficina General</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} · {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="ea-label">Categoría</label>
              <select
                className="ea-input"
                value={form.category}
                onChange={(e) =>
                  setForm({ ...form, category: e.target.value as DocumentCategory })
                }
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="ea-label">Título del documento</label>
            <input
              className="ea-input"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              required
            />
          </div>
          <div>
            <label className="ea-label">Archivo (se subirá a /Espacio Arquitectura App/01_Obras/...)</label>
            <label className="ea-btn-secondary cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              <span>{file ? file.name : 'Seleccionar archivo'}</span>
              <input
                type="file"
                className="hidden"
                onChange={(e) => setFile(e.target.files?.[0] || null)}
              />
            </label>
          </div>
          <div>
            <label className="ea-label">O pegar enlace compartido de Dropbox</label>
            <input
              type="url"
              className="ea-input font-mono text-xs"
              placeholder="https://www.dropbox.com/..."
              value={form.manualUrl}
              onChange={(e) => setForm({ ...form, manualUrl: e.target.value })}
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setModalOpen(false)} className="ea-btn-secondary">
              Cancelar
            </button>
            <button type="submit" disabled={uploading} className="ea-btn-primary">
              {uploading ? 'Subiendo…' : 'Guardar documento'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
