import { useCallback, useEffect, useState } from 'react';
import {
  addDoc,
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { Plus, Trash2, Edit3, PackageCheck, Ban, Paperclip } from 'lucide-react';
import { useAuth } from '@/src/context/AuthContext';
import { useToast } from '@/src/context/ToastContext';
import { getDb } from '@/src/services/firebase';
import { setCached } from '@/src/services/firestoreCache';
import { trackRead, trackWrite } from '@/src/services/quotaTracker';
import {
  extractFirestoreError,
  logAuditEvent,
  mergeAdminEmails,
  reserveFolioSequence,
  stripUndefined,
  todayIso,
} from '@/src/services/firestoreHelpers';
import {
  buildProjectFolderPath,
  isDropboxConnected,
  uploadDropboxAttachment,
} from '@/src/services/dropbox';
import { AttachmentsPanel } from '@/src/components/ui/AttachmentsPanel';
import {
  EmptyState,
  ErrorBanner,
  LoadingRows,
  Modal,
  ModuleHeader,
  StatusText,
  statusToneFor,
} from '@/src/components/ui/Primitives';
import type {
  DropboxAttachment,
  ProjectDoc,
  RequisitionCategory,
  RequisitionDeliveryDoc,
  RequisitionDoc,
  RequisitionItem,
  RequisitionStatus,
} from '@/src/types/ea';

const CATEGORIES: RequisitionCategory[] = [
  'Material',
  'Herramienta',
  'EPP / Seguridad',
  'Equipo',
  'Servicio',
  'Renta',
];

const EDITABLE_STATUSES: RequisitionStatus[] = [
  'BORRADOR',
  'PENDIENTE',
  'ASIGNADA',
  'EN_PROCESO',
  'SUMINISTRO_PARCIAL',
];

function computeMixedType(items: RequisitionItem[]): string {
  const unique = Array.from(new Set(items.map((i) => i.category)));
  if (unique.length === 0) return 'Material';
  if (unique.length === 1) return unique[0];
  return `Mixta (${unique.join(' + ')})`.slice(0, 80);
}

export function RequisitionsModule() {
  const { email, firebaseUser, userDoc } = useAuth();
  const { toast } = useToast();
  const [rows, setRows] = useState<RequisitionDoc[]>([]);
  const [projects, setProjects] = useState<ProjectDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'ALL' | RequisitionStatus>('ALL');

  // Modal crear/editar
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<RequisitionDoc | null>(null);
  const [projectId, setProjectId] = useState('');
  const [priority, setPriority] = useState<'URGENTE' | 'ALTA' | 'MEDIA' | 'BAJA'>('MEDIA');
  const [neededDate, setNeededDate] = useState(todayIso());
  const [notes, setNotes] = useState('');
  const [responsibleName, setResponsibleName] = useState('');
  const [responsibleEmail, setResponsibleEmail] = useState('');
  const [items, setItems] = useState<RequisitionItem[]>([
    { concept: '', unit: 'pza', requestedQty: 1, deliveredQty: 0, category: 'Material' },
  ]);
  const [attachments, setAttachments] = useState<DropboxAttachment[]>([]);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [saving, setSaving] = useState(false);

  // Modal entregas
  const [deliveryReq, setDeliveryReq] = useState<RequisitionDoc | null>(null);
  const [deliveries, setDeliveries] = useState<RequisitionDeliveryDoc[]>([]);
  const [deliveryNotes, setDeliveryNotes] = useState('');
  const [deliverySupplier, setDeliverySupplier] = useState('');
  const [deliveryQtys, setDeliveryQtys] = useState<number[]>([]);

  // Modal cancelar
  const [cancelReq, setCancelReq] = useState<RequisitionDoc | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  // Tiempo real SOLO mientras el módulo está abierto
  useEffect(() => {
    if (!email) return;
    const db = getDb();
    setLoading(true);
    const q = query(
      collection(db, 'requisitions'),
      where('visibleToEmails', 'array-contains', email),
      limit(30),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        trackRead(Math.max(1, snap.docChanges().length));
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<RequisitionDoc, 'id'>) }))
          .sort((a, b) => String(b.folio || '').localeCompare(String(a.folio || '')));
        setRows(list);
        setCached('requisitions:list', list);
        setLoading(false);
      },
      (err) => {
        setError(extractFirestoreError(err));
        setLoading(false);
      },
    );
    return () => unsub();
  }, [email]);

  const loadProjects = useCallback(async () => {
    if (!email) return;
    const db = getDb();
    const snap = await getDocs(
      query(
        collection(db, 'projects'),
        where('visibleToEmails', 'array-contains', email),
        limit(50),
      ),
    );
    trackRead(snap.size);
    setProjects(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ProjectDoc, 'id'>) })));
  }, [email]);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  const openCreate = () => {
    setEditing(null);
    setProjectId(projects[0]?.id || '');
    setPriority('MEDIA');
    setNeededDate(todayIso());
    setNotes('');
    setResponsibleName('');
    setResponsibleEmail('');
    setItems([
      { concept: '', unit: 'pza', requestedQty: 1, deliveredQty: 0, category: 'Material' },
    ]);
    setAttachments([]);
    setPendingFiles([]);
    setModalOpen(true);
  };

  const openEdit = (req: RequisitionDoc) => {
    setEditing(req);
    setProjectId(req.projectId || '');
    setPriority(req.priority || 'MEDIA');
    setNeededDate(req.neededDate || todayIso());
    setNotes(req.notes || '');
    setResponsibleName(req.primaryResponsibleName || '');
    setResponsibleEmail(req.primaryResponsibleEmail || '');
    setItems(
      (req.items || []).map((i) => ({
        concept: i.concept,
        unit: i.unit,
        requestedQty: Number(i.requestedQty || 1),
        deliveredQty: Number(i.deliveredQty || 0),
        category: i.category || 'Material',
      })),
    );
    setAttachments(req.attachments || []);
    setPendingFiles([]);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const validItems = items.filter((i) => i.concept.trim().length > 0);
    if (validItems.length === 0) {
      toast('Agrega al menos una partida con concepto.', 'error');
      return;
    }
    setSaving(true);
    try {
      const db = getDb();
      const proj = projects.find((p) => p.id === projectId);
      const computedType = computeMixedType(validItems);
      const targetFolder = `${
        proj?.dropboxPath ||
        buildProjectFolderPath(proj?.code || 'OFICINA', proj?.name || editing?.projectName || 'General')
      }/01_Requisiciones`.slice(0, 140);

      if (editing) {
        let nextAttachments = [...attachments];
        if (pendingFiles.length > 0 && isDropboxConnected()) {
          for (const file of pendingFiles) {
            const att = await uploadDropboxAttachment(targetFolder, file, email, editing.folio);
            nextAttachments.push(att);
          }
        }
        // Editar manteniendo intactos folio, status, requesterUid, requesterEmail y createdAt
        await setDoc(
          doc(db, 'requisitions', editing.id),
          stripUndefined({
            projectId: proj?.id || editing.projectId,
            projectName: proj?.name || editing.projectName,
            type: computedType,
            priority,
            neededDate,
            notes: notes.trim(),
            items: validItems,
            attachments: nextAttachments,
            primaryResponsibleEmail: responsibleEmail.trim().toLowerCase(),
            primaryResponsibleName: responsibleName.trim(),
            updatedAt: serverTimestamp(),
          }),
          { merge: true },
        );
        trackWrite(1);
        await logAuditEvent({
          module: 'REQUISICIONES',
          action: 'EDITAR_REQUISICION',
          entityId: editing.id,
          entityFolio: editing.folio,
          summary: `Requisición ${editing.folio} editada (${computedType})`,
          actorEmail: email,
          actorName: userDoc?.fullName,
        });
        toast(`Requisición ${editing.folio} actualizada.`, 'success');
      } else {
        const [folio] = await reserveFolioSequence('requisition_counters', 'REQ', 1);
        const uploadedAttachments: DropboxAttachment[] = [...attachments];
        if (pendingFiles.length > 0) {
          if (isDropboxConnected()) {
            for (const file of pendingFiles) {
              const att = await uploadDropboxAttachment(targetFolder, file, email, folio);
              uploadedAttachments.push(att);
            }
          } else {
            toast('Requisición guardada sin adjuntos porque Dropbox no está conectado.', 'info');
          }
        }
        const visibleToEmails = mergeAdminEmails([
          email,
          responsibleEmail,
          ...(proj?.memberEmails || []),
        ]);
        await addDoc(
          collection(db, 'requisitions'),
          stripUndefined({
            folio,
            projectId: proj?.id || '',
            projectName: proj?.name || 'General',
            type: computedType,
            priority,
            status: 'PENDIENTE',
            neededDate,
            notes: notes.trim(),
            items: validItems,
            ...(uploadedAttachments.length > 0 ? { attachments: uploadedAttachments } : {}),
            requesterUid: firebaseUser?.uid || '',
            requesterEmail: email,
            requesterName: userDoc?.fullName || email,
            primaryResponsibleEmail: responsibleEmail.trim().toLowerCase(),
            primaryResponsibleName: responsibleName.trim(),
            visibleToEmails,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        );
        trackWrite(1);
        await logAuditEvent({
          module: 'REQUISICIONES',
          action: 'CREAR_REQUISICION',
          entityFolio: folio,
          summary: `Requisición ${folio} creada (${computedType})`,
          actorEmail: email,
          actorName: userDoc?.fullName,
          visibleToEmails,
        });
        toast(`Requisición ${folio} creada.`, 'success');
      }
      setPendingFiles([]);
      setModalOpen(false);
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const openDeliveries = async (req: RequisitionDoc) => {
    setDeliveryReq(req);
    setDeliveryNotes('');
    setDeliverySupplier('');
    setDeliveryQtys((req.items || []).map(() => 0));
    try {
      const db = getDb();
      const snap = await getDocs(
        query(collection(db, 'requisitions', req.id, 'deliveries'), limit(30)),
      );
      trackRead(snap.size);
      setDeliveries(
        snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<RequisitionDeliveryDoc, 'id'>) })),
      );
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    }
  };

  const handleRegisterDelivery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deliveryReq) return;
    const deliveredLines = (deliveryReq.items || [])
      .map((item, idx) => ({
        concept: item.concept,
        unit: item.unit,
        qty: Math.max(0, Number(deliveryQtys[idx] || 0)),
      }))
      .filter((l) => l.qty > 0);
    if (deliveredLines.length === 0) {
      toast('Indica al menos una cantidad entregada mayor a cero.', 'error');
      return;
    }

    try {
      const db = getDb();
      const updatedItems = (deliveryReq.items || []).map((item, idx) => ({
        ...item,
        deliveredQty: Number(item.deliveredQty || 0) + Math.max(0, Number(deliveryQtys[idx] || 0)),
      }));
      const allComplete = updatedItems.every((i) => i.deliveredQty >= i.requestedQty);
      const nextStatus: RequisitionStatus = allComplete ? 'COMPLETADA' : 'SUMINISTRO_PARCIAL';

      await addDoc(
        collection(db, 'requisitions', deliveryReq.id, 'deliveries'),
        stripUndefined({
          deliveryDate: todayIso(),
          receivedBy: userDoc?.fullName || email,
          supplierName: deliverySupplier.trim(),
          notes: deliveryNotes.trim(),
          items: deliveredLines,
          createdByEmail: email,
          createdAt: serverTimestamp(),
        }),
      );
      await setDoc(
        doc(db, 'requisitions', deliveryReq.id),
        { items: updatedItems, status: nextStatus, updatedAt: serverTimestamp() },
        { merge: true },
      );
      trackWrite(2);
      toast(`Entrega registrada. Estatus: ${nextStatus}.`, 'success');
      setDeliveryReq(null);
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    }
  };

  const handleCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelReq || !cancelReason.trim()) {
      toast('El motivo de cancelación es obligatorio.', 'error');
      return;
    }
    try {
      const db = getDb();
      await setDoc(
        doc(db, 'requisitions', cancelReq.id),
        {
          status: 'CANCELADA',
          cancellationReason: cancelReason.trim(),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
      trackWrite(1);
      toast(`Requisición ${cancelReq.folio} cancelada.`, 'info');
      setCancelReq(null);
      setCancelReason('');
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    }
  };

  const filtered = rows.filter((r) => (statusFilter === 'ALL' ? true : r.status === statusFilter));

  return (
    <div className="space-y-6">
      <ModuleHeader
        title="Requisiciones Mixtas"
        description="Canal en tiempo real mientras esta vista permanece abierta. Permite mezclar categorías en un mismo folio REQ-XXXX."
        actions={
          <button type="button" onClick={openCreate} className="ea-btn-primary">
            <Plus className="w-3.5 h-3.5" />
            <span>Nueva requisición</span>
          </button>
        }
      />

      {error && <ErrorBanner message={error} />}

      <div className="flex flex-wrap gap-2">
        {(['ALL', 'PENDIENTE', 'EN_PROCESO', 'SUMINISTRO_PARCIAL', 'COMPLETADA', 'CANCELADA'] as const).map(
          (st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 text-xs font-medium border cursor-pointer transition-colors ${
                statusFilter === st
                  ? 'border-[#1A1A1A] dark:border-[#F2F2F2] bg-[#EAEAEA] dark:bg-[#2A2A2A] text-[#1A1A1A] dark:text-[#F2F2F2]'
                  : 'border-[#DCDCDC] dark:border-[#2E2E2E] text-[#666666] dark:text-[#A3A3A3]'
              }`}
            >
              {st === 'ALL' ? 'Todas' : st}
            </button>
          ),
        )}
      </div>

      {loading ? (
        <LoadingRows cols={6} rows={5} />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="Sin requisiciones en este filtro"
          description="Crea una nueva requisición con folio atómico consecutivo REQ-XXXX."
          action={
            <button type="button" onClick={openCreate} className="ea-btn-accent">
              Crear requisición
            </button>
          }
        />
      ) : (
        <div className="ea-card overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr>
                <th className="ea-th">Folio</th>
                <th className="ea-th">Obra</th>
                <th className="ea-th">Tipo / Categorías</th>
                <th className="ea-th">Prioridad</th>
                <th className="ea-th">Responsable</th>
                <th className="ea-th">Estatus</th>
                <th className="ea-th text-right">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((req) => {
                const canEdit = EDITABLE_STATUSES.includes(req.status);
                return (
                  <tr key={req.id} className="hover:bg-[#F7F7F7] dark:hover:bg-[#242424]">
                    <td className="ea-td font-mono text-[#1A1A1A] dark:text-[#E5E5E5]">
                      {req.folio}
                    </td>
                    <td className="ea-td">
                      <div className="font-semibold">{req.projectName}</div>
                      <div className="text-[11px] font-mono text-[#7A7A7A] dark:text-[#8A8A8A] flex items-center gap-2">
                        <span>
                          Req. {req.neededDate} · {(req.items || []).length} partidas
                        </span>
                        {(req.attachments?.length || 0) > 0 && (
                          <span className="inline-flex items-center gap-0.5 text-[#1A1A1A] dark:text-[#E5E5E5]">
                            <Paperclip className="w-3 h-3" />
                            {req.attachments?.length}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="ea-td text-xs max-w-[200px] truncate">{req.type}</td>
                    <td className="ea-td">
                      <StatusText label={req.priority} tone={statusToneFor(req.priority)} />
                    </td>
                    <td className="ea-td text-xs">{req.primaryResponsibleName || 'Sin asignar'}</td>
                    <td className="ea-td">
                      <StatusText label={req.status} tone={statusToneFor(req.status)} />
                    </td>
                    <td className="ea-td text-right whitespace-nowrap">
                      {canEdit && (
                        <>
                          <button
                            type="button"
                            onClick={() => openEdit(req)}
                            className="ea-btn-secondary !px-2 !py-1.5 mr-1"
                            title="Editar"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openDeliveries(req)}
                            className="ea-btn-secondary !px-2 !py-1.5 mr-1"
                            title="Registrar entrega"
                          >
                            <PackageCheck className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setCancelReq(req);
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
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Modal Crear/Editar Requisición */}
      <Modal
        open={modalOpen}
        title={editing ? `Editar ${editing.folio}` : 'Nueva requisición mixta'}
        subtitle={`Tipo calculado: ${computeMixedType(items)}`}
        onClose={() => setModalOpen(false)}
        maxWidth="max-w-3xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="ea-label">Obra</label>
              <select
                className="ea-input"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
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
              <label className="ea-label">Prioridad</label>
              <select
                className="ea-input"
                value={priority}
                onChange={(e) => setPriority(e.target.value as 'URGENTE' | 'ALTA' | 'MEDIA' | 'BAJA')}
              >
                <option value="URGENTE">URGENTE</option>
                <option value="ALTA">ALTA</option>
                <option value="MEDIA">MEDIA</option>
                <option value="BAJA">BAJA</option>
              </select>
            </div>
            <div>
              <label className="ea-label">Fecha requerida</label>
              <input
                type="date"
                className="ea-input font-mono"
                value={neededDate}
                onChange={(e) => setNeededDate(e.target.value)}
              />
            </div>
            <div>
              <label className="ea-label">Responsable principal (nombre)</label>
              <input
                className="ea-input"
                value={responsibleName}
                onChange={(e) => setResponsibleName(e.target.value)}
              />
            </div>
            <div className="sm:col-span-2">
              <label className="ea-label">Responsable principal (correo)</label>
              <input
                type="email"
                className="ea-input font-mono"
                value={responsibleEmail}
                onChange={(e) => setResponsibleEmail(e.target.value)}
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="ea-label !mb-0">Partidas (puedes mezclar categorías)</label>
              <button
                type="button"
                onClick={() =>
                  setItems([
                    ...items,
                    {
                      concept: '',
                      unit: 'pza',
                      requestedQty: 1,
                      deliveredQty: 0,
                      category: 'Material',
                    },
                  ])
                }
                className="ea-btn-secondary !py-1 !px-2.5"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Agregar partida</span>
              </button>
            </div>
            <div className="space-y-2">
              {items.map((item, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                  <input
                    className="ea-input col-span-12 sm:col-span-4"
                    placeholder="Concepto"
                    value={item.concept}
                    onChange={(e) => {
                      const next = [...items];
                      next[idx] = { ...next[idx], concept: e.target.value };
                      setItems(next);
                    }}
                    required
                  />
                  <select
                    className="ea-input col-span-5 sm:col-span-3"
                    value={item.category}
                    onChange={(e) => {
                      const next = [...items];
                      next[idx] = {
                        ...next[idx],
                        category: e.target.value as RequisitionCategory,
                      };
                      setItems(next);
                    }}
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    className="ea-input font-mono col-span-3 sm:col-span-2"
                    value={item.requestedQty}
                    onChange={(e) => {
                      const next = [...items];
                      next[idx] = { ...next[idx], requestedQty: Number(e.target.value) };
                      setItems(next);
                    }}
                  />
                  <input
                    className="ea-input col-span-3 sm:col-span-2"
                    placeholder="Unidad"
                    value={item.unit}
                    onChange={(e) => {
                      const next = [...items];
                      next[idx] = { ...next[idx], unit: e.target.value };
                      setItems(next);
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setItems(items.filter((_, i) => i !== idx))}
                    disabled={items.length === 1}
                    className="col-span-1 p-2 text-[#A8544E] disabled:opacity-30 cursor-pointer"
                    aria-label="Eliminar partida"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div>
            <label className="ea-label">Notas / especificaciones</label>
            <textarea
              className="ea-input min-h-[60px]"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>

          <AttachmentsPanel
            label="Adjuntos de la requisición (cotizaciones, PDF, fotos, XML, Excel)"
            folderPath={(() => {
              const p = projects.find((item) => item.id === projectId);
              const base =
                p?.dropboxPath ||
                buildProjectFolderPath(p?.code || 'OFICINA', p?.name || editing?.projectName || 'General');
              return `${base}/01_Requisiciones`;
            })()}
            uploadedByEmail={email}
            prefix={editing?.folio}
            attachments={attachments}
            onChange={setAttachments}
            deferUpload={!editing}
            pendingFiles={pendingFiles}
            onPendingFilesChange={setPendingFiles}
          />

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="ea-btn-secondary">
              Cancelar
            </button>
            <button type="submit" disabled={saving} className="ea-btn-primary">
              {saving ? 'Guardando…' : editing ? 'Guardar cambios' : 'Generar folio REQ'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Entregas */}
      <Modal
        open={Boolean(deliveryReq)}
        title={`Entregas · ${deliveryReq?.folio || ''}`}
        subtitle="Registra cantidades recibidas para actualizar automáticamente el estatus."
        onClose={() => setDeliveryReq(null)}
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleRegisterDelivery} className="space-y-4">
          <div className="space-y-2">
            {(deliveryReq?.items || []).map((item, idx) => (
              <div
                key={idx}
                className="flex items-center justify-between gap-3 border-b border-[#EAEAEA] dark:border-[#2A2A2A] pb-2"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold truncate">{item.concept}</div>
                  <div className="text-[11px] font-mono text-[#7A7A7A] dark:text-[#8A8A8A]">
                    Entregado: {item.deliveredQty} / {item.requestedQty} {item.unit}
                  </div>
                </div>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  className="ea-input font-mono w-28"
                  value={deliveryQtys[idx] || 0}
                  onChange={(e) => {
                    const next = [...deliveryQtys];
                    next[idx] = Number(e.target.value);
                    setDeliveryQtys(next);
                  }}
                />
              </div>
            ))}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="ea-label">Proveedor (opcional)</label>
              <input
                className="ea-input"
                value={deliverySupplier}
                onChange={(e) => setDeliverySupplier(e.target.value)}
              />
            </div>
            <div>
              <label className="ea-label">Notas de entrega</label>
              <input
                className="ea-input"
                value={deliveryNotes}
                onChange={(e) => setDeliveryNotes(e.target.value)}
              />
            </div>
          </div>
          {deliveries.length > 0 && (
            <div className="pt-2 border-t border-[#EAEAEA] dark:border-[#2A2A2A]">
              <p className="ea-label">Historial previo ({deliveries.length})</p>
              <div className="space-y-1 text-[11px] font-mono text-[#666666] dark:text-[#A3A3A3]">
                {deliveries.map((d) => (
                  <div key={d.id}>
                    {d.deliveryDate} · {d.receivedBy} · {d.notes || 'Sin notas'}
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setDeliveryReq(null)} className="ea-btn-secondary">
              Cerrar
            </button>
            <button type="submit" className="ea-btn-primary">
              Registrar entrega
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Cancelar */}
      <Modal
        open={Boolean(cancelReq)}
        title={`Cancelar ${cancelReq?.folio || ''}`}
        onClose={() => setCancelReq(null)}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleCancel} className="space-y-4">
          <div>
            <label className="ea-label">Motivo obligatorio de cancelación</label>
            <textarea
              className="ea-input min-h-[80px]"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              required
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCancelReq(null)} className="ea-btn-secondary">
              Volver
            </button>
            <button type="submit" className="ea-btn-danger">
              Confirmar cancelación
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
