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
  type DocumentData,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { Plus, CheckCircle2, Ban, ExternalLink, Paperclip } from 'lucide-react';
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
  reserveFolioSequence,
  stripUndefined,
  todayIso,
} from '@/src/services/firestoreHelpers';
import {
  buildProjectFolderPath,
  DROPBOX_ROOT,
  isDropboxConnected,
  uploadDropboxAttachment,
} from '@/src/services/dropbox';
import { AttachmentsPanel } from '@/src/components/ui/AttachmentsPanel';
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
import type { DropboxAttachment, PaymentMethod, ProjectDoc, PurchaseDoc } from '@/src/types/ea';

const CACHE_KEY = 'purchases:list';
const PAGE_SIZE = 30;
const PAYMENT_METHODS: PaymentMethod[] = [
  'Efectivo',
  'Tarjeta corporativa',
  'Transferencia',
  'Crédito',
  'Reembolso',
];

export function PurchasesModule() {
  const { email, userDoc } = useAuth();
  const { toast } = useToast();
  const [rows, setRows] = useState<PurchaseDoc[]>([]);
  const [projects, setProjects] = useState<ProjectDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastDoc, setLastDoc] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [lastLoadedAt, setLastLoadedAt] = useState<number | null>(null);

  const [statusFilter, setStatusFilter] = useState('ALL');
  const [invoiceFilter, setInvoiceFilter] = useState('ALL');
  const [search, setSearch] = useState('');

  // Modal alta
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [form, setForm] = useState({
    purchaseDate: todayIso(),
    projectId: '',
    requisitionFolio: '',
    supplierName: '',
    concept: '',
    amountMxn: 0,
    paymentMethod: 'Transferencia' as PaymentMethod,
    invoiceStatus: 'PENDIENTE_FACTURA' as 'FACTURADA' | 'PENDIENTE_FACTURA' | 'NO_REQUIERE',
    invoiceFolio: '',
    notes: '',
  });

  // Modal adjuntos de compra existente
  const [attachTarget, setAttachTarget] = useState<PurchaseDoc | null>(null);
  const [attachDraft, setAttachDraft] = useState<DropboxAttachment[]>([]);
  const [savingAttach, setSavingAttach] = useState(false);

  // Modal cancelar
  const [cancelItem, setCancelItem] = useState<PurchaseDoc | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  // Modal factura
  const [invoiceItem, setInvoiceItem] = useState<PurchaseDoc | null>(null);
  const [invoiceFolioEdit, setInvoiceFolioEdit] = useState('');
  const [invoiceStatusEdit, setInvoiceStatusEdit] = useState<'FACTURADA' | 'PENDIENTE_FACTURA' | 'NO_REQUIERE'>('FACTURADA');

  const fetchData = useCallback(
    async (mode: 'init' | 'force' | 'more') => {
      if (!email) return;
      if (mode === 'init') {
        const hit = getCached<PurchaseDoc[]>(CACHE_KEY);
        if (hit) {
          setRows(hit.data);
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
            ? query(collection(db, 'purchases'), ...constraints, startAfter(lastDoc))
            : query(collection(db, 'purchases'), ...constraints);

        const snap = await getDocs(q);
        trackRead(snap.size);
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<PurchaseDoc, 'id'>) }))
          .sort((a, b) => String(b.folio || '').localeCompare(String(a.folio || '')));

        const merged = mode === 'more' ? [...rows, ...list] : list;
        setRows(merged);
        setLastDoc(snap.docs[snap.docs.length - 1] || null);
        setHasMore(snap.size === PAGE_SIZE);
        setCached(CACHE_KEY, merged);
        setLastLoadedAt(Date.now());

        if (projects.length === 0) {
          const pSnap = await getDocs(
            query(
              collection(db, 'projects'),
              where('visibleToEmails', 'array-contains', email),
              limit(50),
            ),
          );
          trackRead(pSnap.size);
          setProjects(pSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ProjectDoc, 'id'>) })));
        }
      } catch (err) {
        setError(extractFirestoreError(err));
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [email, lastDoc, projects.length, rows],
  );

  useEffect(() => {
    void fetchData('init');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [email]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.requisitionFolio.trim()) {
      toast('Toda compra debe vincularse a un folio de requisición (ej. REQ-0001).', 'error');
      return;
    }
    setSaving(true);
    try {
      const db = getDb();
      const [folio] = await reserveFolioSequence('purchase_counters', 'CMP', 1);
      const proj = projects.find((p) => p.id === form.projectId);

      let receiptDropboxUrl = '';
      let receiptDropboxPath = '';
      const attachments: DropboxAttachment[] = [];
      const targetFolder = proj
        ? `${proj.dropboxPath || buildProjectFolderPath(proj.code, proj.name)}/02_Compras_y_Comprobantes`
        : `${DROPBOX_ROOT}/02_Compras_y_Facturas`;

      if (pendingFiles.length > 0) {
        if (isDropboxConnected()) {
          for (const file of pendingFiles) {
            const att = await uploadDropboxAttachment(targetFolder, file, email, folio);
            attachments.push(att);
          }
          receiptDropboxUrl = attachments[0]?.dropboxUrl || '';
          receiptDropboxPath = attachments[0]?.dropboxPath || '';
        } else {
          toast('Compra guardada sin comprobantes porque Dropbox no está conectado.', 'info');
        }
      }

      const visibleToEmails = mergeAdminEmails([email, ...(proj?.memberEmails || [])]);
      await addDoc(
        collection(db, 'purchases'),
        stripUndefined({
          folio,
          purchaseDate: form.purchaseDate,
          projectId: proj?.id || '',
          projectName: proj?.name || 'General',
          supplierName: form.supplierName.trim(),
          concept: form.concept.trim(),
          amountMxn: Math.max(0, Number(form.amountMxn || 0)),
          paymentMethod: form.paymentMethod,
          status: 'REGISTRADA',
          invoiceStatus: form.invoiceStatus,
          invoiceFolio: form.invoiceFolio.trim(),
          distributions: [
            {
              projectId: proj?.id || '',
              projectName: proj?.name || 'General',
              requisitionFolio: form.requisitionFolio.trim().toUpperCase(),
              amountMxn: Math.max(0, Number(form.amountMxn || 0)),
            },
          ],
          ...(receiptDropboxUrl ? { receiptDropboxUrl, receiptDropboxPath } : {}),
          ...(attachments.length > 0 ? { attachments } : {}),
          notes: form.notes.trim(),
          createdByEmail: email,
          visibleToEmails,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
      trackWrite(1);
      await logAuditEvent({
        module: 'COMPRAS',
        action: 'REGISTRAR_COMPRA',
        entityFolio: folio,
        summary: `Compra ${folio} por ${formatMxn(form.amountMxn)} (${form.supplierName})`,
        actorEmail: email,
        actorName: userDoc?.fullName,
      });

      invalidateCache(CACHE_KEY);
      invalidateCache('dashboard:');
      setModalOpen(false);
      setPendingFiles([]);
      toast(`Compra ${folio} registrada.`, 'success');
      await fetchData('force');
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAttachments = async () => {
    if (!attachTarget) return;
    setSavingAttach(true);
    try {
      const first = attachDraft[0];
      await setDoc(
        doc(getDb(), 'purchases', attachTarget.id),
        stripUndefined({
          attachments: attachDraft,
          ...(first?.dropboxUrl ? { receiptDropboxUrl: first.dropboxUrl } : {}),
          ...(first?.dropboxPath ? { receiptDropboxPath: first.dropboxPath } : {}),
          updatedAt: serverTimestamp(),
        }),
        { merge: true },
      );
      trackWrite(1);
      invalidateCache(CACHE_KEY);
      setAttachTarget(null);
      toast('Adjuntos de la compra actualizados.', 'success');
      await fetchData('force');
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    } finally {
      setSavingAttach(false);
    }
  };

  const handleVerify = async (p: PurchaseDoc) => {
    try {
      await setDoc(
        doc(getDb(), 'purchases', p.id),
        { status: 'VERIFICADA', updatedAt: serverTimestamp() },
        { merge: true },
      );
      trackWrite(1);
      invalidateCache(CACHE_KEY);
      toast(`Compra ${p.folio} verificada.`, 'success');
      await fetchData('force');
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    }
  };

  const handleUpdateInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invoiceItem) return;
    try {
      await setDoc(
        doc(getDb(), 'purchases', invoiceItem.id),
        {
          invoiceStatus: invoiceStatusEdit,
          invoiceFolio: invoiceFolioEdit.trim(),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
      trackWrite(1);
      invalidateCache(CACHE_KEY);
      setInvoiceItem(null);
      toast('Estatus de facturación actualizado.', 'success');
      await fetchData('force');
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    }
  };

  const handleCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelItem || !cancelReason.trim()) return;
    try {
      await setDoc(
        doc(getDb(), 'purchases', cancelItem.id),
        {
          status: 'CANCELADA',
          cancellationReason: cancelReason.trim(),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
      trackWrite(1);
      invalidateCache(CACHE_KEY);
      setCancelItem(null);
      setCancelReason('');
      toast(`Compra ${cancelItem.folio} cancelada.`, 'info');
      await fetchData('force');
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    }
  };

  const filtered = rows.filter((p) => {
    if (statusFilter !== 'ALL' && p.status !== statusFilter) return false;
    if (invoiceFilter !== 'ALL' && p.invoiceStatus !== invoiceFilter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return (
        String(p.folio).toLowerCase().includes(q) ||
        String(p.supplierName).toLowerCase().includes(q) ||
        String(p.projectName).toLowerCase().includes(q) ||
        String(p.concept).toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="space-y-6">
      <ModuleHeader
        title="Compras y Comprobantes"
        description="Registro con folio atómico CMP-XXXX vinculado a requisición. Respalda PDF y XML originales directamente en Dropbox."
        lastLoadedAt={lastLoadedAt}
        onRefresh={() => fetchData('force')}
        refreshing={loading}
        actions={
          <button
            type="button"
            onClick={() => {
              setForm({
                purchaseDate: todayIso(),
                projectId: projects[0]?.id || '',
                requisitionFolio: '',
                supplierName: '',
                concept: '',
                amountMxn: 0,
                paymentMethod: 'Transferencia',
                invoiceStatus: 'PENDIENTE_FACTURA',
                invoiceFolio: '',
                notes: '',
              });
              setPendingFiles([]);
              setModalOpen(true);
            }}
            className="ea-btn-primary"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Registrar compra</span>
          </button>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => fetchData('force')} />}

      <div className="flex flex-col sm:flex-row gap-3">
        <input
          className="ea-input sm:max-w-xs"
          placeholder="Buscar por folio, proveedor, obra…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          className="ea-input sm:w-44"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
        >
          <option value="ALL">Todos los estatus</option>
          <option value="REGISTRADA">REGISTRADA</option>
          <option value="VERIFICADA">VERIFICADA</option>
          <option value="CANCELADA">CANCELADA</option>
        </select>
        <select
          className="ea-input sm:w-48"
          value={invoiceFilter}
          onChange={(e) => setInvoiceFilter(e.target.value)}
        >
          <option value="ALL">Toda facturación</option>
          <option value="FACTURADA">FACTURADA</option>
          <option value="PENDIENTE_FACTURA">PENDIENTE_FACTURA</option>
          <option value="NO_REQUIERE">NO_REQUIERE</option>
        </select>
      </div>

      {loading ? (
        <LoadingRows cols={7} rows={5} />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="Sin compras registradas"
          description="Registra una compra vinculada a un folio de requisición para generar el consecutivo CMP-XXXX."
        />
      ) : (
        <>
          <div className="ea-card overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className="ea-th">Folio / Req.</th>
                  <th className="ea-th">Fecha</th>
                  <th className="ea-th">Proveedor / Obra</th>
                  <th className="ea-th">Método</th>
                  <th className="ea-th text-right">Monto</th>
                  <th className="ea-th">Factura / Estatus</th>
                  <th className="ea-th text-right">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((p) => (
                  <tr key={p.id} className="hover:bg-[#F7F7F7] dark:hover:bg-[#242424]">
                    <td className="ea-td">
                      <div className="font-mono text-[#1A1A1A] dark:text-[#E5E5E5]">{p.folio}</div>
                      <div className="font-mono text-[10px] text-[#7A7A7A] dark:text-[#8A8A8A]">
                        {p.distributions?.[0]?.requisitionFolio || '—'}
                      </div>
                    </td>
                    <td className="ea-td font-mono">{p.purchaseDate}</td>
                    <td className="ea-td">
                      <div className="font-semibold">{p.supplierName}</div>
                      <div className="text-[11px] text-[#7A7A7A] dark:text-[#8A8A8A]">
                        {p.projectName} · {p.concept}
                      </div>
                    </td>
                    <td className="ea-td text-xs">{p.paymentMethod}</td>
                    <td className="ea-td text-right font-mono tabular-nums">
                      {formatMxn(p.amountMxn)}
                    </td>
                    <td className="ea-td">
                      <div className="flex flex-col gap-0.5">
                        <StatusText label={p.status} tone={statusToneFor(p.status)} />
                        <span className="text-[10px] text-[#7A7A7A] dark:text-[#8A8A8A]">
                          {p.invoiceStatus}
                          {p.invoiceFolio ? ` · ${p.invoiceFolio}` : ''}
                        </span>
                      </div>
                    </td>
                    <td className="ea-td text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => {
                          setAttachTarget(p);
                          setAttachDraft(p.attachments || []);
                        }}
                        className="ea-btn-secondary !px-2 !py-1.5 mr-1 inline-flex items-center gap-1"
                        title="Adjuntos en Dropbox"
                      >
                        <Paperclip className="w-3.5 h-3.5" />
                        {(p.attachments?.length || 0) > 0 && (
                          <span className="font-mono text-[10px]">{p.attachments?.length}</span>
                        )}
                      </button>
                      {p.receiptDropboxUrl && (
                        <a
                          href={p.receiptDropboxUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="ea-btn-secondary !px-2 !py-1.5 mr-1 inline-flex"
                          title="Abrir comprobante en Dropbox"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}
                      {p.status === 'REGISTRADA' && (
                        <button
                          type="button"
                          onClick={() => handleVerify(p)}
                          className="ea-btn-sage !px-2 !py-1.5 mr-1"
                          title="Verificar compra"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {p.status !== 'CANCELADA' && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setInvoiceItem(p);
                              setInvoiceFolioEdit(p.invoiceFolio || '');
                              setInvoiceStatusEdit(p.invoiceStatus);
                            }}
                            className="ea-btn-secondary !px-2 !py-1.5 mr-1 text-[11px]"
                          >
                            Factura
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setCancelItem(p);
                              setCancelReason('');
                            }}
                            className="ea-btn-danger !px-2 !py-1.5"
                            title="Cancelar"
                          >
                            <Ban className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <LoadMoreBar
            count={rows.length}
            hasMore={hasMore}
            loading={loadingMore}
            onLoadMore={() => fetchData('more')}
          />
        </>
      )}

      {/* Modal Alta */}
      <Modal
        open={modalOpen}
        title="Registrar compra"
        subtitle="Genera un folio atómico CMP-XXXX vinculado a la requisición de origen."
        onClose={() => setModalOpen(false)}
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="ea-label">Folio requisición vinculado</label>
              <input
                className="ea-input font-mono uppercase"
                placeholder="REQ-0001"
                value={form.requisitionFolio}
                onChange={(e) => setForm({ ...form, requisitionFolio: e.target.value })}
                required
              />
            </div>
            <div>
              <label className="ea-label">Fecha de compra</label>
              <input
                type="date"
                className="ea-input font-mono"
                value={form.purchaseDate}
                onChange={(e) => setForm({ ...form, purchaseDate: e.target.value })}
                required
              />
            </div>
            <div>
              <label className="ea-label">Obra</label>
              <select
                className="ea-input"
                value={form.projectId}
                onChange={(e) => setForm({ ...form, projectId: e.target.value })}
              >
                <option value="">General</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} · {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="ea-label">Proveedor</label>
              <input
                className="ea-input"
                value={form.supplierName}
                onChange={(e) => setForm({ ...form, supplierName: e.target.value })}
                required
              />
            </div>
            <div className="sm:col-span-2">
              <label className="ea-label">Concepto</label>
              <input
                className="ea-input"
                value={form.concept}
                onChange={(e) => setForm({ ...form, concept: e.target.value })}
                required
              />
            </div>
            <div>
              <label className="ea-label">Monto MXN</label>
              <input
                type="number"
                step="0.01"
                min="0"
                className="ea-input font-mono"
                value={form.amountMxn}
                onChange={(e) => setForm({ ...form, amountMxn: Number(e.target.value) })}
                required
              />
            </div>
            <div>
              <label className="ea-label">Método de pago</label>
              <select
                className="ea-input"
                value={form.paymentMethod}
                onChange={(e) =>
                  setForm({ ...form, paymentMethod: e.target.value as PaymentMethod })
                }
              >
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="ea-label">Estatus facturación</label>
              <select
                className="ea-input"
                value={form.invoiceStatus}
                onChange={(e) =>
                  setForm({
                    ...form,
                    invoiceStatus: e.target.value as
                      | 'FACTURADA'
                      | 'PENDIENTE_FACTURA'
                      | 'NO_REQUIERE',
                  })
                }
              >
                <option value="PENDIENTE_FACTURA">PENDIENTE_FACTURA</option>
                <option value="FACTURADA">FACTURADA</option>
                <option value="NO_REQUIERE">NO_REQUIERE</option>
              </select>
            </div>
            <div>
              <label className="ea-label">Folio factura (opcional)</label>
              <input
                className="ea-input font-mono"
                value={form.invoiceFolio}
                onChange={(e) => setForm({ ...form, invoiceFolio: e.target.value })}
              />
            </div>
          </div>

          <AttachmentsPanel
            label="Comprobantes y facturas (PDF, XML, imágenes, Excel)"
            folderPath={(() => {
              const p = projects.find((item) => item.id === form.projectId);
              return p
                ? `${p.dropboxPath || buildProjectFolderPath(p.code, p.name)}/02_Compras_y_Comprobantes`
                : `${DROPBOX_ROOT}/02_Compras_y_Facturas`;
            })()}
            uploadedByEmail={email}
            attachments={[]}
            onChange={() => {}}
            deferUpload
            pendingFiles={pendingFiles}
            onPendingFilesChange={setPendingFiles}
          />

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="ea-btn-secondary">
              Cancelar
            </button>
            <button type="submit" disabled={saving} className="ea-btn-primary">
              {saving ? 'Guardando…' : 'Generar folio CMP'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(invoiceItem)}
        title={`Facturación · ${invoiceItem?.folio || ''}`}
        onClose={() => setInvoiceItem(null)}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleUpdateInvoice} className="space-y-4">
          <div>
            <label className="ea-label">Estatus</label>
            <select
              className="ea-input"
              value={invoiceStatusEdit}
              onChange={(e) =>
                setInvoiceStatusEdit(
                  e.target.value as 'FACTURADA' | 'PENDIENTE_FACTURA' | 'NO_REQUIERE',
                )
              }
            >
              <option value="FACTURADA">FACTURADA</option>
              <option value="PENDIENTE_FACTURA">PENDIENTE_FACTURA</option>
              <option value="NO_REQUIERE">NO_REQUIERE</option>
            </select>
          </div>
          <div>
            <label className="ea-label">Folio fiscal / factura</label>
            <input
              className="ea-input font-mono"
              value={invoiceFolioEdit}
              onChange={(e) => setInvoiceFolioEdit(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setInvoiceItem(null)} className="ea-btn-secondary">
              Cancelar
            </button>
            <button type="submit" className="ea-btn-primary">
              Guardar
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(cancelItem)}
        title={`Cancelar ${cancelItem?.folio || ''}`}
        onClose={() => setCancelItem(null)}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleCancel} className="space-y-4">
          <div>
            <label className="ea-label">Motivo obligatorio</label>
            <textarea
              className="ea-input min-h-[80px]"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              required
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCancelItem(null)} className="ea-btn-secondary">
              Volver
            </button>
            <button type="submit" className="ea-btn-danger">
              Cancelar compra
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(attachTarget)}
        title={`Comprobantes y adjuntos · ${attachTarget?.folio || ''}`}
        subtitle={`${attachTarget?.supplierName || ''} · ${attachTarget?.projectName || ''}`}
        onClose={() => setAttachTarget(null)}
        maxWidth="max-w-lg"
      >
        <div className="space-y-4">
          <AttachmentsPanel
            label="Archivos en Dropbox"
            folderPath={(() => {
              const p = projects.find((item) => item.id === attachTarget?.projectId);
              return p
                ? `${p.dropboxPath || buildProjectFolderPath(p.code, p.name)}/02_Compras_y_Comprobantes`
                : `${DROPBOX_ROOT}/02_Compras_y_Facturas`;
            })()}
            uploadedByEmail={email}
            prefix={attachTarget?.folio}
            attachments={attachDraft}
            onChange={setAttachDraft}
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setAttachTarget(null)} className="ea-btn-secondary">
              Cerrar
            </button>
            <button
              type="button"
              onClick={handleSaveAttachments}
              disabled={savingAttach}
              className="ea-btn-primary"
            >
              {savingAttach ? 'Guardando…' : 'Guardar adjuntos'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
