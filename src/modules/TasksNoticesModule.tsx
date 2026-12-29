import { useEffect, useState } from 'react';
import {
  addDoc,
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { Plus, Send, CheckCircle2, Lock } from 'lucide-react';
import { useAuth } from '@/src/context/AuthContext';
import { useToast } from '@/src/context/ToastContext';
import { getDb } from '@/src/services/firebase';
import { trackRead, trackWrite } from '@/src/services/quotaTracker';
import {
  extractFirestoreError,
  mergeAdminEmails,
  reserveFolioSequence,
  stripUndefined,
  todayIso,
} from '@/src/services/firestoreHelpers';
import {
  EmptyState,
  ErrorBanner,
  LoadingRows,
  Modal,
  ModuleHeader,
  SegmentedTabs,
  StatusText,
  statusToneFor,
} from '@/src/components/ui/Primitives';
import type { TaskDoc } from '@/src/types/ea';

export function TasksNoticesModule() {
  const { email } = useAuth();
  const { toast } = useToast();
  const [tab, setTab] = useState<'tasks' | 'notices'>('tasks');
  const [tasks, setTasks] = useState<TaskDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [taskModal, setTaskModal] = useState(false);
  const [tForm, setTForm] = useState({
    title: '',
    description: '',
    dueDate: todayIso(),
    priority: 'MEDIA' as 'ALTA' | 'MEDIA' | 'BAJA',
    assignedToEmail: '',
    assignedToName: '',
    projectName: '',
    privateAdminOnly: false,
  });

  // Emisor de notificaciones a la app Android
  const [nTitle, setNTitle] = useState('');
  const [nMessage, setNMessage] = useState('');
  const [nModule, setNModule] = useState('INICIO');
  const [nPriority, setNPriority] = useState<'ALTA' | 'NORMAL'>('NORMAL');
  const [nRoles, setNRoles] = useState<string[]>(['RESIDENTE_OBRA', 'COMPRAS', 'ADMINISTRADOR']);
  const [nExtraEmails, setNExtraEmails] = useState('');
  const [sendingNotice, setSendingNotice] = useState(false);

  // Listener en tiempo real SOLO mientras la vista está abierta
  useEffect(() => {
    if (!email) return;
    const db = getDb();
    const q = query(
      collection(db, 'tasks'),
      where('visibleToEmails', 'array-contains', email),
      limit(40),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        trackRead(Math.max(1, snap.docChanges().length));
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<TaskDoc, 'id'>) }))
          .sort((a, b) => String(b.folio || '').localeCompare(String(a.folio || '')));
        setTasks(list);
        setLoading(false);
      },
      (err) => {
        setError(extractFirestoreError(err));
        setLoading(false);
      },
    );
    return () => unsub();
  }, [email]);

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const db = getDb();
      const [folio] = await reserveFolioSequence('task_counters', 'PEN', 1);
      const visibleToEmails = tForm.privateAdminOnly
        ? mergeAdminEmails([email])
        : mergeAdminEmails([email, tForm.assignedToEmail]);

      await addDoc(
        collection(db, 'tasks'),
        stripUndefined({
          folio,
          title: tForm.title.trim(),
          description: tForm.description.trim(),
          dueDate: tForm.dueDate,
          priority: tForm.priority,
          status: 'PENDIENTE',
          assignedToEmail: tForm.assignedToEmail.trim().toLowerCase(),
          assignedToName: tForm.assignedToName.trim(),
          projectName: tForm.projectName.trim(),
          privateAdminOnly: Boolean(tForm.privateAdminOnly),
          ...(tForm.privateAdminOnly ? { adminAccessEmails: mergeAdminEmails([email]) } : {}),
          visibleToEmails,
          createdByEmail: email,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
      trackWrite(1);
      setTaskModal(false);
      toast(`Pendiente ${folio} creado.`, 'success');
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    }
  };

  const handleCompleteTask = async (task: TaskDoc) => {
    try {
      await setDoc(
        doc(getDb(), 'tasks', task.id),
        { status: 'COMPLETADA', updatedAt: serverTimestamp() },
        { merge: true },
      );
      trackWrite(1);
      toast(`${task.folio} completado.`, 'success');
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    }
  };

  const handleSendNotice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nTitle.trim() || !nMessage.trim()) return;
    setSendingNotice(true);
    try {
      const extra = nExtraEmails
        .split(/[\s,;]+/)
        .map((s) => s.trim().toLowerCase())
        .filter((s) => s.includes('@'));

      await addDoc(collection(getDb(), 'notifications'), {
        title: nTitle.trim(),
        message: nMessage.trim(),
        targetModule: nModule,
        priority: nPriority,
        allowedRoleCodes: nRoles,
        visibleToEmails: mergeAdminEmails([email, ...extra]),
        createdByEmail: email,
        createdAt: serverTimestamp(),
      });
      trackWrite(1);
      setNTitle('');
      setNMessage('');
      setNExtraEmails('');
      toast('Aviso enviado a la app móvil EA.', 'success');
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    } finally {
      setSendingNotice(false);
    }
  };

  const toggleRole = (role: string) => {
    setNRoles((prev) =>
      prev.includes(role) ? prev.filter((r) => r !== role) : [...prev, role],
    );
  };

  return (
    <div className="space-y-6">
      <ModuleHeader
        title="Pendientes, Agenda y Avisos"
        description="Gestión de pendientes PEN-XXXX en tiempo real (incluidos privados de dirección) y emisor de alertas segmentadas a la app móvil."
        actions={
          <button
            type="button"
            onClick={() => {
              setTForm({
                title: '',
                description: '',
                dueDate: todayIso(),
                priority: 'MEDIA',
                assignedToEmail: '',
                assignedToName: '',
                projectName: '',
                privateAdminOnly: false,
              });
              setTaskModal(true);
            }}
            className="ea-btn-primary"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Nuevo pendiente</span>
          </button>
        }
      />

      {error && <ErrorBanner message={error} />}

      <SegmentedTabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'tasks', label: 'Pendientes', count: tasks.length },
          { id: 'notices', label: 'Enviar Aviso a la App' },
        ]}
      />

      {tab === 'tasks' ? (
        loading ? (
          <LoadingRows cols={5} rows={4} />
        ) : tasks.length === 0 ? (
          <EmptyState
            title="Sin pendientes"
            description="Crea tareas operativas o pendientes privados exclusivos de Dirección."
          />
        ) : (
          <div className="ea-card overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className="ea-th">Folio</th>
                  <th className="ea-th">Título / Detalle</th>
                  <th className="ea-th">Vencimiento</th>
                  <th className="ea-th">Prioridad</th>
                  <th className="ea-th">Estatus</th>
                  <th className="ea-th text-right">Acción</th>
                </tr>
              </thead>
              <tbody>
                {tasks.map((t) => (
                  <tr key={t.id}>
                    <td className="ea-td font-mono text-[#1A1A1A] dark:text-[#E5E5E5]">
                      <span className="inline-flex items-center gap-1">
                        {t.privateAdminOnly && <Lock className="w-3 h-3" />}
                        {t.folio}
                      </span>
                    </td>
                    <td className="ea-td">
                      <div className="font-semibold">{t.title}</div>
                      <div className="text-[11px] text-[#7A7A7A] dark:text-[#8A8A8A]">
                        {t.projectName || 'General'} · {t.assignedToName || t.assignedToEmail || 'Sin asignar'}
                      </div>
                    </td>
                    <td className="ea-td font-mono">{t.dueDate}</td>
                    <td className="ea-td">
                      <StatusText label={t.priority} tone={statusToneFor(t.priority)} />
                    </td>
                    <td className="ea-td">
                      <StatusText label={t.status} tone={statusToneFor(t.status)} />
                    </td>
                    <td className="ea-td text-right">
                      {t.status !== 'COMPLETADA' && (
                        <button
                          type="button"
                          onClick={() => handleCompleteTask(t)}
                          className="ea-btn-sage !px-2.5 !py-1.5"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Completar</span>
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : (
        <form onSubmit={handleSendNotice} className="ea-card p-6 max-w-2xl space-y-4">
          <h2 className="font-display text-2xl font-semibold">Emisor de alertas EA</h2>
          <div>
            <label className="ea-label">Título del aviso</label>
            <input
              className="ea-input"
              value={nTitle}
              onChange={(e) => setNTitle(e.target.value)}
              placeholder="Ej. Cierre de nómina viernes 13:00"
              required
            />
          </div>
          <div>
            <label className="ea-label">Mensaje</label>
            <textarea
              className="ea-input min-h-[88px]"
              value={nMessage}
              onChange={(e) => setNMessage(e.target.value)}
              required
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="ea-label">Módulo destino</label>
              <select
                className="ea-input"
                value={nModule}
                onChange={(e) => setNModule(e.target.value)}
              >
                <option value="INICIO">Inicio</option>
                <option value="REQUISICIONES">Requisiciones</option>
                <option value="COMPRAS">Compras</option>
                <option value="PERSONAL">Personal y Nómina</option>
                <option value="INVENTARIO">Inventario</option>
                <option value="OBRAS">Obras</option>
              </select>
            </div>
            <div>
              <label className="ea-label">Prioridad</label>
              <select
                className="ea-input"
                value={nPriority}
                onChange={(e) => setNPriority(e.target.value as 'ALTA' | 'NORMAL')}
              >
                <option value="NORMAL">NORMAL</option>
                <option value="ALTA">ALTA</option>
              </select>
            </div>
          </div>
          <div>
            <p className="ea-label">Roles destinatarios</p>
            <div className="flex flex-wrap gap-2">
              {['ADMIN_PRINCIPAL', 'ADMIN_GENERAL', 'ADMINISTRADOR', 'RESIDENTE_OBRA', 'COMPRAS'].map(
                (r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => toggleRole(r)}
                    className={`px-2.5 py-1.5 text-[11px] font-mono border cursor-pointer ${
                      nRoles.includes(r)
                        ? 'border-[#1A1A1A] dark:border-[#F2F2F2] bg-[#EAEAEA] dark:bg-[#2A2A2A]'
                        : 'border-[#DCDCDC] dark:border-[#2E2E2E] opacity-60'
                    }`}
                  >
                    {r}
                  </button>
                ),
              )}
            </div>
          </div>
          <div>
            <label className="ea-label">Correos adicionales (opcional, separados por coma)</label>
            <input
              className="ea-input font-mono text-xs"
              value={nExtraEmails}
              onChange={(e) => setNExtraEmails(e.target.value)}
            />
          </div>
          <button type="submit" disabled={sendingNotice} className="ea-btn-primary">
            <Send className="w-3.5 h-3.5" />
            <span>{sendingNotice ? 'Enviando…' : 'Publicar aviso'}</span>
          </button>
        </form>
      )}

      <Modal open={taskModal} title="Nuevo pendiente PEN" onClose={() => setTaskModal(false)}>
        <form onSubmit={handleCreateTask} className="space-y-4">
          <div>
            <label className="ea-label">Título</label>
            <input
              className="ea-input"
              value={tForm.title}
              onChange={(e) => setTForm({ ...tForm, title: e.target.value })}
              required
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="ea-label">Fecha compromiso</label>
              <input
                type="date"
                className="ea-input font-mono"
                value={tForm.dueDate}
                onChange={(e) => setTForm({ ...tForm, dueDate: e.target.value })}
              />
            </div>
            <div>
              <label className="ea-label">Prioridad</label>
              <select
                className="ea-input"
                value={tForm.priority}
                onChange={(e) =>
                  setTForm({ ...tForm, priority: e.target.value as 'ALTA' | 'MEDIA' | 'BAJA' })
                }
              >
                <option value="ALTA">ALTA</option>
                <option value="MEDIA">MEDIA</option>
                <option value="BAJA">BAJA</option>
              </select>
            </div>
            <div>
              <label className="ea-label">Asignado (nombre)</label>
              <input
                className="ea-input"
                value={tForm.assignedToName}
                onChange={(e) => setTForm({ ...tForm, assignedToName: e.target.value })}
              />
            </div>
            <div>
              <label className="ea-label">Asignado (correo)</label>
              <input
                type="email"
                className="ea-input font-mono"
                value={tForm.assignedToEmail}
                onChange={(e) => setTForm({ ...tForm, assignedToEmail: e.target.value })}
              />
            </div>
          </div>
          <div>
            <label className="ea-label">Descripción</label>
            <textarea
              className="ea-input min-h-[70px]"
              value={tForm.description}
              onChange={(e) => setTForm({ ...tForm, description: e.target.value })}
            />
          </div>
          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              className="accent-[#1A1A1A] dark:accent-[#F2F2F2]"
              checked={tForm.privateAdminOnly}
              onChange={(e) => setTForm({ ...tForm, privateAdminOnly: e.target.checked })}
            />
            <span>Pendiente privado (visible únicamente para Dirección / Admins)</span>
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setTaskModal(false)} className="ea-btn-secondary">
              Cancelar
            </button>
            <button type="submit" className="ea-btn-primary">
              Crear pendiente
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
