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
import { Plus, Wallet, Ban, Paperclip } from 'lucide-react';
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
import { buildSafeMonthFolder, DROPBOX_ROOT } from '@/src/services/dropbox';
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
import type {
  AccountPayableDoc,
  DropboxAttachment,
  PayablePayment,
  PaymentMethod,
  ProjectDoc,
} from '@/src/types/ea';

const CACHE_KEY = 'payables:list';
const PAGE_SIZE = 30;

export function PayablesModule() {
  const { email, userDoc } = useAuth();
  const { toast } = useToast();
  const [rows, setRows] = useState<AccountPayableDoc[]>([]);
  const [projects, setProjects] = useState<ProjectDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastDoc, setLastDoc] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [lastLoadedAt, setLastLoadedAt] = useState<number | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({
    supplierName: '',
    projectId: '',
    concept: '',
    totalAmountMxn: 0,
    dueDate: todayIso(),
    invoiceFolio: '',
    notes: '',
  });

  const [paymentTarget, setPaymentTarget] = useState<AccountPayableDoc | null>(null);
  const [payAmount, setPayAmount] = useState(0);
  const [payDate, setPayDate] = useState(todayIso());
  const [payMethod, setPayMethod] = useState<PaymentMethod>('Transferencia');
  const [payRef, setPayRef] = useState('');
  const [payAttachments, setPayAttachments] = useState<DropboxAttachment[]>([]);

  const [attachTarget, setAttachTarget] = useState<AccountPayableDoc | null>(null);
  const [attachDraft, setAttachDraft] = useState<DropboxAttachment[]>([]);
  const [savingAttach, setSavingAttach] = useState(false);

  const [cancelTarget, setCancelTarget] = useState<AccountPayableDoc | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  const fetchData = useCallback(
    async (mode: 'init' | 'force' | 'more') => {
      if (!email) return;
      if (mode === 'init') {
        const hit = getCached<AccountPayableDoc[]>(CACHE_KEY);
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
            ? query(collection(db, 'accounts_payable'), ...constraints, startAfter(lastDoc))
            : query(collection(db, 'accounts_payable'), ...constraints);

        const snap = await getDocs(q);
        trackRead(snap.size);
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<AccountPayableDoc, 'id'>) }))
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
    try {
      const db = getDb();
      const [folio] = await reserveFolioSequence('payable_counters', 'CXP', 1);
      const proj = projects.find((p) => p.id === form.projectId);
      const visibleToEmails = mergeAdminEmails([email]);
      await addDoc(
        collection(db, 'accounts_payable'),
        stripUndefined({
          folio,
          supplierName: form.supplierName.trim(),
          projectId: proj?.id || '',
          projectName: proj?.name || 'General',
          concept: form.concept.trim(),
          totalAmountMxn: Math.max(0, Number(form.totalAmountMxn || 0)),
          paidAmountMxn: 0,
          dueDate: form.dueDate,
          status: 'PENDIENTE',
          invoiceFolio: form.invoiceFolio.trim(),
          payments: [],
          notes: form.notes.trim(),
          visibleToEmails,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
      trackWrite(1);
      invalidateCache(CACHE_KEY);
      invalidateCache('dashboard:');
      setModalOpen(false);
      toast(`Cuenta por pagar ${folio} registrada.`, 'success');
      await fetchData('force');
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    }
  };

  const handleAddPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paymentTarget) return;
    const amt = Math.max(0, Number(payAmount || 0));
    if (amt <= 0) {
      toast('El abono debe ser mayor a cero.', 'error');
      return;
    }
    const prevPaid = Number(paymentTarget.paidAmountMxn || 0);
    const total = Number(paymentTarget.totalAmountMxn || 0);
    const nextPaid = Math.min(total, prevPaid + amt); // Monotónico creciente

    const newPayment: PayablePayment = {
      id: `${Date.now()}`,
      amountMxn: amt,
      paymentDate: payDate,
      method: payMethod,
      reference: payRef.trim(),
      registeredByEmail: email,
    };

    const nextPayments = [...(paymentTarget.payments || []), newPayment];
    const nextStatus = nextPaid >= total ? 'LIQUIDADO' : 'PAGO_PARCIAL';

    try {
      await setDoc(
        doc(getDb(), 'accounts_payable', paymentTarget.id),
        {
          payments: nextPayments,
          paidAmountMxn: nextPaid,
          status: nextStatus,
          attachments: payAttachments,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
      trackWrite(1);
      await logAuditEvent({
        module: 'FINANZAS_CXP',
        action: 'REGISTRAR_ABONO',
        entityFolio: paymentTarget.folio,
        summary: `Abono ${formatMxn(amt)} en ${paymentTarget.folio} (${nextStatus})`,
        actorEmail: email,
        actorName: userDoc?.fullName,
      });
      invalidateCache(CACHE_KEY);
      invalidateCache('dashboard:');
      setPaymentTarget(null);
      setPayAmount(0);
      setPayRef('');
      setPayAttachments([]);
      toast(`Abono registrado. Nuevo estatus: ${nextStatus}.`, 'success');
      await fetchData('force');
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    }
  };

  const handleSaveAttachments = async () => {
    if (!attachTarget) return;
    setSavingAttach(true);
    try {
      await setDoc(
        doc(getDb(), 'accounts_payable', attachTarget.id),
        {
          attachments: attachDraft,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
      trackWrite(1);
      invalidateCache(CACHE_KEY);
      setAttachTarget(null);
      toast('Adjuntos actualizados.', 'success');
      await fetchData('force');
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    } finally {
      setSavingAttach(false);
    }
  };

  const handleCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelTarget || !cancelReason.trim()) return;
    try {
      await setDoc(
        doc(getDb(), 'accounts_payable', cancelTarget.id),
        {
          status: 'CANCELADA',
          cancellationReason: cancelReason.trim(),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
      trackWrite(1);
      invalidateCache(CACHE_KEY);
      invalidateCache('dashboard:');
      setCancelTarget(null);
      setCancelReason('');
      toast(`Cuenta ${cancelTarget.folio} cancelada.`, 'info');
      await fetchData('force');
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    }
  };

  return (
    <div className="space-y-6">
      <ModuleHeader
        title="Finanzas — Cuentas por Pagar"
        description="Control de vencimientos CXP-XXXX con historial inmutable de abonos acumulativos."
        lastLoadedAt={lastLoadedAt}
        onRefresh={() => fetchData('force')}
        refreshing={loading}
        actions={
          <button
            type="button"
            onClick={() => {
              setForm({
                supplierName: '',
                projectId: projects[0]?.id || '',
                concept: '',
                totalAmountMxn: 0,
                dueDate: todayIso(),
                invoiceFolio: '',
                notes: '',
              });
              setModalOpen(true);
            }}
            className="ea-btn-primary"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Nueva CxP</span>
          </button>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => fetchData('force')} />}

      {loading ? (
        <LoadingRows cols={7} rows={5} />
      ) : rows.length === 0 ? (
        <EmptyState
          title="Sin cuentas por pagar"
          description="Registra compromisos a proveedores para controlar vencimientos y abonos."
        />
      ) : (
        <>
          <div className="ea-card overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className="ea-th">Folio</th>
                  <th className="ea-th">Proveedor / Concepto</th>
                  <th className="ea-th">Vencimiento</th>
                  <th className="ea-th text-right">Total</th>
                  <th className="ea-th text-right">Pagado</th>
                  <th className="ea-th text-right">Saldo</th>
                  <th className="ea-th">Estatus</th>
                  <th className="ea-th text-right">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((cxp) => {
                  const balance = Math.max(
                    0,
                    Number(cxp.totalAmountMxn || 0) - Number(cxp.paidAmountMxn || 0),
                  );
                  return (
                    <tr key={cxp.id} className="hover:bg-[#F7F7F7] dark:hover:bg-[#242424]">
                      <td className="ea-td font-mono text-[#1A1A1A] dark:text-[#E5E5E5]">
                        {cxp.folio}
                      </td>
                      <td className="ea-td">
                        <div className="font-semibold">{cxp.supplierName}</div>
                        <div className="text-[11px] text-[#7A7A7A] dark:text-[#8A8A8A]">
                          {cxp.projectName} · {cxp.concept}
                        </div>
                      </td>
                      <td className="ea-td font-mono">{cxp.dueDate}</td>
                      <td className="ea-td text-right font-mono tabular-nums">
                        {formatMxn(cxp.totalAmountMxn)}
                      </td>
                      <td className="ea-td text-right font-mono tabular-nums text-[#3F6B57] dark:text-[#83B09A]">
                        {formatMxn(cxp.paidAmountMxn)}
                      </td>
                      <td className="ea-td text-right font-mono tabular-nums font-semibold">
                        {formatMxn(balance)}
                      </td>
                      <td className="ea-td">
                        <StatusText label={cxp.status} tone={statusToneFor(cxp.status)} />
                      </td>
                      <td className="ea-td text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => {
                            setAttachTarget(cxp);
                            setAttachDraft(cxp.attachments || []);
                          }}
                          className="ea-btn-secondary !px-2 !py-1.5 mr-1 inline-flex items-center gap-1"
                          title="Adjuntos en Dropbox"
                        >
                          <Paperclip className="w-3.5 h-3.5" />
                          {(cxp.attachments?.length || 0) > 0 && (
                            <span className="font-mono text-[10px]">{cxp.attachments?.length}</span>
                          )}
                        </button>
                        {cxp.status !== 'LIQUIDADO' && cxp.status !== 'CANCELADA' && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setPaymentTarget(cxp);
                                setPayAmount(balance);
                                setPayDate(todayIso());
                                setPayAttachments(cxp.attachments || []);
                              }}
                              className="ea-btn-accent !px-2.5 !py-1.5 mr-1"
                            >
                              <Wallet className="w-3.5 h-3.5" />
                              <span>Abonar</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setCancelTarget(cxp);
                                setCancelReason('');
                              }}
                              className="ea-btn-danger !px-2 !py-1.5"
                            >
                              <Ban className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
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

      <Modal
        open={modalOpen}
        title="Nueva cuenta por pagar"
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="ea-label">Proveedor</label>
              <input
                className="ea-input"
                value={form.supplierName}
                onChange={(e) => setForm({ ...form, supplierName: e.target.value })}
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
              <label className="ea-label">Monto total MXN</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                className="ea-input font-mono"
                value={form.totalAmountMxn}
                onChange={(e) => setForm({ ...form, totalAmountMxn: Number(e.target.value) })}
                required
              />
            </div>
            <div>
              <label className="ea-label">Fecha vencimiento</label>
              <input
                type="date"
                className="ea-input font-mono"
                value={form.dueDate}
                onChange={(e) => setForm({ ...form, dueDate: e.target.value })}
                required
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setModalOpen(false)} className="ea-btn-secondary">
              Cancelar
            </button>
            <button type="submit" className="ea-btn-primary">
              Generar folio CXP
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(paymentTarget)}
        title={`Registrar abono · ${paymentTarget?.folio || ''}`}
        subtitle={`Saldo pendiente actual: ${formatMxn(
          Math.max(
            0,
            Number(paymentTarget?.totalAmountMxn || 0) -
              Number(paymentTarget?.paidAmountMxn || 0),
          ),
        )}`}
        onClose={() => setPaymentTarget(null)}
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleAddPayment} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="ea-label">Monto del abono</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                className="ea-input font-mono"
                value={payAmount}
                onChange={(e) => setPayAmount(Number(e.target.value))}
                required
              />
            </div>
            <div>
              <label className="ea-label">Fecha</label>
              <input
                type="date"
                className="ea-input font-mono"
                value={payDate}
                onChange={(e) => setPayDate(e.target.value)}
              />
            </div>
            <div>
              <label className="ea-label">Método</label>
              <select
                className="ea-input"
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
              >
                <option value="Transferencia">Transferencia</option>
                <option value="Efectivo">Efectivo</option>
                <option value="Tarjeta corporativa">Tarjeta corporativa</option>
                <option value="Crédito">Crédito</option>
              </select>
            </div>
            <div>
              <label className="ea-label">Referencia</label>
              <input
                className="ea-input font-mono"
                value={payRef}
                onChange={(e) => setPayRef(e.target.value)}
              />
            </div>
          </div>

          {(paymentTarget?.payments || []).length > 0 && (
            <div className="border-t border-[#EAEAEA] dark:border-[#2A2A2A] pt-3">
              <p className="ea-label">Abonos registrados (inmutables)</p>
              <div className="space-y-1 text-[11px] font-mono text-[#666666] dark:text-[#A3A3A3]">
                {paymentTarget?.payments.map((pay) => (
                  <div key={pay.id}>
                    {pay.paymentDate} · {formatMxn(pay.amountMxn)} · {pay.method} {pay.reference}
                  </div>
                ))}
              </div>
            </div>
          )}

          <AttachmentsPanel
            label="Comprobantes de pago / facturas (PDF, XML, imágenes, Excel)"
            folderPath={`${DROPBOX_ROOT}/02_Compras_y_Facturas/Cuentas_por_Pagar/${buildSafeMonthFolder()}`}
            uploadedByEmail={email}
            prefix={paymentTarget?.folio}
            attachments={payAttachments}
            onChange={setPayAttachments}
          />

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setPaymentTarget(null)} className="ea-btn-secondary">
              Cancelar
            </button>
            <button type="submit" className="ea-btn-primary">
              Confirmar abono
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(cancelTarget)}
        title={`Cancelar ${cancelTarget?.folio || ''}`}
        onClose={() => setCancelTarget(null)}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleCancel} className="space-y-4">
          <textarea
            className="ea-input min-h-[80px]"
            placeholder="Nota o motivo de cancelación…"
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
            required
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCancelTarget(null)} className="ea-btn-secondary">
              Volver
            </button>
            <button type="submit" className="ea-btn-danger">
              Cancelar CxP
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(attachTarget)}
        title={`Adjuntos · ${attachTarget?.folio || ''}`}
        subtitle={`${attachTarget?.supplierName || ''} · ${attachTarget?.concept || ''}`}
        onClose={() => setAttachTarget(null)}
        maxWidth="max-w-lg"
      >
        <div className="space-y-4">
          <AttachmentsPanel
            label="Archivos en Dropbox"
            folderPath={`${DROPBOX_ROOT}/02_Compras_y_Facturas/Cuentas_por_Pagar/${buildSafeMonthFolder()}`}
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
