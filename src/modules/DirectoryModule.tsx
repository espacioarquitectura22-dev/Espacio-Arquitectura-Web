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
import { Plus, Edit3, Paperclip } from 'lucide-react';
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
  buildEntityFolderPath,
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
  SegmentedTabs,
} from '@/src/components/ui/Primitives';
import type { ClientDoc, DropboxAttachment, SupplierDoc } from '@/src/types/ea';

export function DirectoryModule() {
  const { email } = useAuth();
  const { toast } = useToast();
  const [tab, setTab] = useState<'clients' | 'suppliers'>('clients');
  const [clients, setClients] = useState<ClientDoc[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [clientModal, setClientModal] = useState(false);
  const [editingClient, setEditingClient] = useState<ClientDoc | null>(null);
  const [cForm, setCForm] = useState({
    name: '',
    company: '',
    email: '',
    phone: '',
    rfc: '',
    address: '',
    notes: '',
  });
  const [clientAttachments, setClientAttachments] = useState<DropboxAttachment[]>([]);
  const [clientPendingFiles, setClientPendingFiles] = useState<File[]>([]);

  const [supplierModal, setSupplierModal] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<SupplierDoc | null>(null);
  const [sForm, setSForm] = useState({
    name: '',
    specialty: '',
    contactName: '',
    phone: '',
    email: '',
    rfc: '',
    creditDays: 0,
    paymentTerms: '',
    notes: '',
  });
  const [supplierAttachments, setSupplierAttachments] = useState<DropboxAttachment[]>([]);
  const [supplierPendingFiles, setSupplierPendingFiles] = useState<File[]>([]);

  const loadAll = useCallback(async () => {
    if (!email) return;
    setLoading(true);
    setError(null);
    try {
      const db = getDb();
      const [cS, sS] = await Promise.all([
        getDocs(
          query(
            collection(db, 'clients'),
            where('adminAccessEmails', 'array-contains', email),
            limit(50),
          ),
        ),
        getDocs(
          query(
            collection(db, 'suppliers'),
            where('visibleToEmails', 'array-contains', email),
            limit(50),
          ),
        ),
      ]);
      trackRead(cS.size + sS.size);
      setClients(cS.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ClientDoc, 'id'>) })));
      setSuppliers(sS.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SupplierDoc, 'id'>) })));
    } catch (err) {
      setError(extractFirestoreError(err));
    } finally {
      setLoading(false);
    }
  }, [email]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSaveClient = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const db = getDb();
      const nextAtts = [...clientAttachments];
      if (!editingClient && clientPendingFiles.length > 0) {
        if (isDropboxConnected()) {
          const folder = buildEntityFolderPath('03_Clientes', cForm.name.trim() || 'Cliente');
          for (const file of clientPendingFiles) {
            nextAtts.push(await uploadDropboxAttachment(folder, file, email));
          }
        } else {
          toast('Cliente guardado sin adjuntos porque Dropbox no está conectado.', 'info');
        }
      }
      const payload = stripUndefined({
        ...cForm,
        rfc: cForm.rfc.trim().toUpperCase(),
        ...(editingClient || nextAtts.length > 0 ? { attachments: nextAtts } : {}),
        adminAccessEmails: mergeAdminEmails([email]),
        ...(editingClient ? {} : { createdAt: serverTimestamp() }),
        updatedAt: serverTimestamp(),
      });
      if (editingClient) {
        await setDoc(doc(db, 'clients', editingClient.id), payload, { merge: true });
      } else {
        await addDoc(collection(db, 'clients'), payload);
      }
      trackWrite(1);
      setClientPendingFiles([]);
      setClientModal(false);
      toast('Cliente guardado.', 'success');
      await loadAll();
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    }
  };

  const handleSaveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const db = getDb();
      const nextAtts = [...supplierAttachments];
      if (!editingSupplier && supplierPendingFiles.length > 0) {
        if (isDropboxConnected()) {
          const folder = buildEntityFolderPath('04_Proveedores', sForm.name.trim() || 'Proveedor');
          for (const file of supplierPendingFiles) {
            nextAtts.push(await uploadDropboxAttachment(folder, file, email));
          }
        } else {
          toast('Proveedor guardado sin adjuntos porque Dropbox no está conectado.', 'info');
        }
      }
      const payload = stripUndefined({
        ...sForm,
        rfc: sForm.rfc.trim().toUpperCase(),
        creditDays: Math.max(0, Number(sForm.creditDays || 0)),
        ...(editingSupplier || nextAtts.length > 0 ? { attachments: nextAtts } : {}),
        visibleToEmails: mergeAdminEmails([email]),
        ...(editingSupplier ? {} : { createdAt: serverTimestamp() }),
        updatedAt: serverTimestamp(),
      });
      if (editingSupplier) {
        await setDoc(doc(db, 'suppliers', editingSupplier.id), payload, { merge: true });
      } else {
        await addDoc(collection(db, 'suppliers'), payload);
      }
      trackWrite(1);
      setSupplierPendingFiles([]);
      setSupplierModal(false);
      toast('Proveedor guardado.', 'success');
      await loadAll();
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    }
  };

  return (
    <div className="space-y-6">
      <ModuleHeader
        title="Clientes y Proveedores"
        description="Catálogo de clientes (acceso exclusivo administradores) y proveedores con condiciones de crédito y RFC."
        onRefresh={loadAll}
        refreshing={loading}
        actions={
          tab === 'clients' ? (
            <button
              type="button"
              onClick={() => {
                setEditingClient(null);
                setCForm({ name: '', company: '', email: '', phone: '', rfc: '', address: '', notes: '' });
                setClientAttachments([]);
                setClientPendingFiles([]);
                setClientModal(true);
              }}
              className="ea-btn-primary"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Nuevo cliente</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setEditingSupplier(null);
                setSForm({
                  name: '',
                  specialty: '',
                  contactName: '',
                  phone: '',
                  email: '',
                  rfc: '',
                  creditDays: 0,
                  paymentTerms: '',
                  notes: '',
                });
                setSupplierAttachments([]);
                setSupplierPendingFiles([]);
                setSupplierModal(true);
              }}
              className="ea-btn-primary"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Nuevo proveedor</span>
            </button>
          )
        }
      />

      {error && <ErrorBanner message={error} onRetry={loadAll} />}

      <SegmentedTabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'clients', label: 'Clientes (Admin)', count: clients.length },
          { id: 'suppliers', label: 'Proveedores', count: suppliers.length },
        ]}
      />

      {loading ? (
        <LoadingRows cols={5} rows={4} />
      ) : tab === 'clients' ? (
        clients.length === 0 ? (
          <EmptyState title="Sin clientes registrados" description="Agrega los datos fiscales y de contacto de tus clientes." />
        ) : (
          <div className="ea-card overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className="ea-th">Cliente</th>
                  <th className="ea-th">Empresa</th>
                  <th className="ea-th">Contacto</th>
                  <th className="ea-th">RFC</th>
                  <th className="ea-th text-right">Editar</th>
                </tr>
              </thead>
              <tbody>
                {clients.map((c) => (
                  <tr key={c.id}>
                    <td className="ea-td font-semibold">
                      <span className="inline-flex items-center gap-1.5">
                        {c.name}
                        {(c.attachments?.length || 0) > 0 && (
                          <span className="inline-flex items-center gap-0.5 font-mono text-[10px] font-normal text-[#666666] dark:text-[#A3A3A3]">
                            <Paperclip className="w-3 h-3" />
                            {c.attachments?.length}
                          </span>
                        )}
                      </span>
                    </td>
                    <td className="ea-td">{c.company || '—'}</td>
                    <td className="ea-td text-[11px] font-mono">
                      <div>{c.email || '—'}</div>
                      <div className="text-[#7A7A7A]">{c.phone || ''}</div>
                    </td>
                    <td className="ea-td font-mono">{c.rfc || '—'}</td>
                    <td className="ea-td text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingClient(c);
                          setCForm({
                            name: c.name || '',
                            company: c.company || '',
                            email: c.email || '',
                            phone: c.phone || '',
                            rfc: c.rfc || '',
                            address: c.address || '',
                            notes: c.notes || '',
                          });
                          setClientAttachments(c.attachments || []);
                          setClientPendingFiles([]);
                          setClientModal(true);
                        }}
                        className="ea-btn-secondary !px-2.5 !py-1.5"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : suppliers.length === 0 ? (
        <EmptyState title="Sin proveedores registrados" description="Registra proveedores, especialidades y días de crédito." />
      ) : (
        <div className="ea-card overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr>
                <th className="ea-th">Proveedor</th>
                <th className="ea-th">Especialidad</th>
                <th className="ea-th">Contacto</th>
                <th className="ea-th">RFC / Crédito</th>
                <th className="ea-th text-right">Editar</th>
              </tr>
            </thead>
            <tbody>
              {suppliers.map((s) => (
                <tr key={s.id}>
                  <td className="ea-td font-semibold">
                    <span className="inline-flex items-center gap-1.5">
                      {s.name}
                      {(s.attachments?.length || 0) > 0 && (
                        <span className="inline-flex items-center gap-0.5 font-mono text-[10px] font-normal text-[#666666] dark:text-[#A3A3A3]">
                          <Paperclip className="w-3 h-3" />
                          {s.attachments?.length}
                        </span>
                      )}
                    </span>
                  </td>
                  <td className="ea-td">{s.specialty}</td>
                  <td className="ea-td text-[11px] font-mono">
                    <div>{s.contactName || '—'}</div>
                    <div className="text-[#7A7A7A]">{s.phone || s.email || ''}</div>
                  </td>
                  <td className="ea-td font-mono text-[11px]">
                    {s.rfc || '—'} · {s.creditDays || 0} días
                  </td>
                  <td className="ea-td text-right">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingSupplier(s);
                        setSForm({
                          name: s.name || '',
                          specialty: s.specialty || '',
                          contactName: s.contactName || '',
                          phone: s.phone || '',
                          email: s.email || '',
                          rfc: s.rfc || '',
                          creditDays: Number(s.creditDays || 0),
                          paymentTerms: s.paymentTerms || '',
                          notes: s.notes || '',
                        });
                        setSupplierAttachments(s.attachments || []);
                        setSupplierPendingFiles([]);
                        setSupplierModal(true);
                      }}
                      className="ea-btn-secondary !px-2.5 !py-1.5"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={clientModal} title={editingClient ? 'Editar cliente' : 'Nuevo cliente'} onClose={() => setClientModal(false)}>
        <form onSubmit={handleSaveClient} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><label className="ea-label">Nombre</label><input className="ea-input" value={cForm.name} onChange={(e) => setCForm({ ...cForm, name: e.target.value })} required /></div>
            <div><label className="ea-label">Razón social / Empresa</label><input className="ea-input" value={cForm.company} onChange={(e) => setCForm({ ...cForm, company: e.target.value })} /></div>
            <div><label className="ea-label">Correo</label><input type="email" className="ea-input font-mono" value={cForm.email} onChange={(e) => setCForm({ ...cForm, email: e.target.value })} /></div>
            <div><label className="ea-label">Teléfono</label><input className="ea-input font-mono" value={cForm.phone} onChange={(e) => setCForm({ ...cForm, phone: e.target.value })} /></div>
            <div><label className="ea-label">RFC</label><input className="ea-input font-mono uppercase" value={cForm.rfc} onChange={(e) => setCForm({ ...cForm, rfc: e.target.value })} /></div>
            <div><label className="ea-label">Dirección</label><input className="ea-input" value={cForm.address} onChange={(e) => setCForm({ ...cForm, address: e.target.value })} /></div>
          </div>
          <AttachmentsPanel
            label="Documentos del cliente (constancia fiscal, contratos, PDF, fotos, XML, Excel)"
            folderPath={buildEntityFolderPath('03_Clientes', cForm.name || 'Cliente')}
            uploadedByEmail={email}
            attachments={clientAttachments}
            onChange={setClientAttachments}
            deferUpload={!editingClient}
            pendingFiles={clientPendingFiles}
            onPendingFilesChange={setClientPendingFiles}
          />
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setClientModal(false)} className="ea-btn-secondary">Cancelar</button>
            <button type="submit" className="ea-btn-primary">Guardar cliente</button>
          </div>
        </form>
      </Modal>

      <Modal open={supplierModal} title={editingSupplier ? 'Editar proveedor' : 'Nuevo proveedor'} onClose={() => setSupplierModal(false)}>
        <form onSubmit={handleSaveSupplier} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><label className="ea-label">Nombre comercial</label><input className="ea-input" value={sForm.name} onChange={(e) => setSForm({ ...sForm, name: e.target.value })} required /></div>
            <div><label className="ea-label">Especialidad</label><input className="ea-input" value={sForm.specialty} onChange={(e) => setSForm({ ...sForm, specialty: e.target.value })} required /></div>
            <div><label className="ea-label">Contacto</label><input className="ea-input" value={sForm.contactName} onChange={(e) => setSForm({ ...sForm, contactName: e.target.value })} /></div>
            <div><label className="ea-label">Teléfono</label><input className="ea-input font-mono" value={sForm.phone} onChange={(e) => setSForm({ ...sForm, phone: e.target.value })} /></div>
            <div><label className="ea-label">RFC</label><input className="ea-input font-mono uppercase" value={sForm.rfc} onChange={(e) => setSForm({ ...sForm, rfc: e.target.value })} /></div>
            <div><label className="ea-label">Días de crédito</label><input type="number" min={0} className="ea-input font-mono" value={sForm.creditDays} onChange={(e) => setSForm({ ...sForm, creditDays: Number(e.target.value) })} /></div>
          </div>
          <AttachmentsPanel
            label="Documentos del proveedor (constancia fiscal, carátula bancaria, PDF, XML, Excel)"
            folderPath={buildEntityFolderPath('04_Proveedores', sForm.name || 'Proveedor')}
            uploadedByEmail={email}
            attachments={supplierAttachments}
            onChange={setSupplierAttachments}
            deferUpload={!editingSupplier}
            pendingFiles={supplierPendingFiles}
            onPendingFilesChange={setSupplierPendingFiles}
          />
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setSupplierModal(false)} className="ea-btn-secondary">Cancelar</button>
            <button type="submit" className="ea-btn-primary">Guardar proveedor</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
