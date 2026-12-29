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
  writeBatch,
  type DocumentData,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { Plus, Upload, Download, ArrowLeftRight, Edit3 } from 'lucide-react';
import { useAuth } from '@/src/context/AuthContext';
import { useToast } from '@/src/context/ToastContext';
import { getDb } from '@/src/services/firebase';
import { getCached, invalidateCache, setCached } from '@/src/services/firestoreCache';
import { trackRead, trackWrite } from '@/src/services/quotaTracker';
import {
  buildCsv,
  downloadTextFile,
  normalizeHeader,
  parseDelimitedText,
} from '@/src/services/csvUtils';
import {
  extractFirestoreError,
  mergeAdminEmails,
  reserveFolioSequence,
  stripUndefined,
} from '@/src/services/firestoreHelpers';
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
import type { InventoryItemDoc, InventoryMovementType } from '@/src/types/ea';

const CACHE_KEY = 'inventory:list';
const PAGE_SIZE = 30;
const MOVEMENT_TYPES: InventoryMovementType[] = [
  'Entrada',
  'Salida',
  'Traslado a obra',
  'Devolución a bodega',
  'Mantenimiento',
  'Ajuste',
];

interface ParsedCsvItem {
  name: string;
  quantity: number;
  category: string;
  unit: string;
  brand: string;
  model: string;
  serialNumber: string;
  location: string;
  responsible: string;
  status: InventoryItemDoc['status'];
  notes: string;
}

export function InventoryModule() {
  const { email } = useAuth();
  const { toast } = useToast();
  const [rows, setRows] = useState<InventoryItemDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastDoc, setLastDoc] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [lastLoadedAt, setLastLoadedAt] = useState<number | null>(null);
  const [search, setSearch] = useState('');

  // Modal alta rápida / edición
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<InventoryItemDoc | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const [form, setForm] = useState({
    name: '',
    quantity: 1,
    category: 'Herramienta',
    unit: 'pza',
    brand: '',
    model: '',
    serialNumber: '',
    location: 'Bodega General',
    responsible: '',
    status: 'Disponible' as InventoryItemDoc['status'],
    notes: '',
  });

  // Modal movimiento
  const [movTarget, setMovTarget] = useState<InventoryItemDoc | null>(null);
  const [movType, setMovType] = useState<InventoryMovementType>('Traslado a obra');
  const [movQty, setMovQty] = useState(1);
  const [movDest, setMovDest] = useState('');
  const [movNotes, setMovNotes] = useState('');

  // Modal importación CSV
  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [csvPreview, setCsvPreview] = useState<ParsedCsvItem[]>([]);
  const [importing, setImporting] = useState(false);

  const fetchData = useCallback(
    async (mode: 'init' | 'force' | 'more') => {
      if (!email) return;
      if (mode === 'init') {
        const hit = getCached<InventoryItemDoc[]>(CACHE_KEY);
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
            ? query(collection(db, 'inventory_items'), ...constraints, startAfter(lastDoc))
            : query(collection(db, 'inventory_items'), ...constraints);

        const snap = await getDocs(q);
        trackRead(snap.size);
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<InventoryItemDoc, 'id'>) }))
          .sort((a, b) => String(b.folio || '').localeCompare(String(a.folio || '')));

        const merged = mode === 'more' ? [...rows, ...list] : list;
        setRows(merged);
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
    [email, lastDoc, rows],
  );

  useEffect(() => {
    void fetchData('init');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [email]);

  const resetForm = () => {
    setEditing(null);
    setForm({
      name: '',
      quantity: 1,
      category: 'Herramienta',
      unit: 'pza',
      brand: '',
      model: '',
      serialNumber: '',
      location: 'Bodega General',
      responsible: '',
      status: 'Disponible',
      notes: '',
    });
  };

  const saveItem = async (addAnother: boolean) => {
    if (!form.name.trim()) {
      toast('El nombre del artículo es obligatorio.', 'error');
      return;
    }
    try {
      const db = getDb();
      const visibleToEmails = mergeAdminEmails([email]);
      if (editing) {
        await setDoc(
          doc(db, 'inventory_items', editing.id),
          stripUndefined({
            ...form,
            name: form.name.trim(),
            quantity: Math.max(0, Number(form.quantity || 0)),
            updatedAt: serverTimestamp(),
          }),
          { merge: true },
        );
        trackWrite(1);
        toast(`Artículo ${editing.folio} actualizado.`, 'success');
      } else {
        const [folio] = await reserveFolioSequence('inventory_counters', 'INV', 1);
        await addDoc(
          collection(db, 'inventory_items'),
          stripUndefined({
            folio,
            ...form,
            name: form.name.trim(),
            quantity: Math.max(0, Number(form.quantity || 0)),
            visibleToEmails,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        );
        trackWrite(1);
        toast(`Artículo ${folio} agregado.`, 'success');
      }
      invalidateCache(CACHE_KEY);
      invalidateCache('dashboard:');
      await fetchData('force');
      if (addAnother) {
        resetForm();
      } else {
        setModalOpen(false);
      }
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    }
  };

  const handleRegisterMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!movTarget) return;
    try {
      const db = getDb();
      await addDoc(
        collection(db, 'inventory_movements'),
        stripUndefined({
          itemId: movTarget.id,
          itemFolio: movTarget.folio,
          itemName: movTarget.name,
          movementType: movType,
          quantity: Math.max(1, Number(movQty || 1)),
          origin: movTarget.location || 'Bodega General',
          destination: movDest.trim() || 'Obra',
          responsible: movTarget.responsible || email,
          notes: movNotes.trim(),
          createdByEmail: email,
          visibleToEmails: mergeAdminEmails([email]),
          createdAt: serverTimestamp(),
        }),
      );
      if (movType === 'Mantenimiento') {
        await setDoc(
          doc(db, 'inventory_items', movTarget.id),
          { status: 'Mantenimiento', updatedAt: serverTimestamp() },
          { merge: true },
        );
      }
      trackWrite(movType === 'Mantenimiento' ? 2 : 1);
      invalidateCache(CACHE_KEY);
      setMovTarget(null);
      setMovDest('');
      setMovNotes('');
      toast(`Movimiento "${movType}" registrado.`, 'success');
      await fetchData('force');
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    }
  };

  const handleDownloadTemplate = () => {
    const csv = buildCsv(
      ['Nombre', 'Cantidad', 'Categoria', 'Unidad', 'Marca', 'Modelo', 'Serie', 'Ubicacion', 'Responsable', 'Estado', 'Notas'],
      [['Rotomartillo SDS', '2', 'Herramienta', 'pza', 'Bosch', 'GBH 2-26', 'SN-001', 'Bodega General', 'Almacén', 'Disponible', 'Ejemplo']],
    );
    downloadTextFile('plantilla_inventario_ea.csv', csv);
  };

  const handleExportCsv = () => {
    const csv = buildCsv(
      ['Folio', 'Nombre', 'Cantidad', 'Categoria', 'Unidad', 'Marca', 'Modelo', 'Serie', 'Ubicacion', 'Responsable', 'Estado', 'Notas'],
      rows.map((r) => [
        r.folio, r.name, r.quantity, r.category, r.unit || '', r.brand || '', r.model || '', r.serialNumber || '', r.location || '', r.responsible || '', r.status, r.notes || '',
      ]),
    );
    downloadTextFile('inventario_actual_ea.csv', csv);
  };

  const handleCsvFile = async (file: File | undefined) => {
    if (!file) return;
    const text = await file.text();
    const { headers, rows: rawRows } = parseDelimitedText(text);
    const normHeaders = headers.map(normalizeHeader);
    const findIdx = (...keys: string[]) =>
      normHeaders.findIndex((h) => keys.some((k) => h === k || h.includes(k)));

    const nameIdx = findIdx('nombre', 'articulo', 'herramienta', 'name');
    if (nameIdx < 0) {
      toast('El archivo debe incluir una columna "Nombre".', 'error');
      return;
    }

    const qtyIdx = findIdx('cantidad', 'qty');
    const catIdx = findIdx('categoria', 'category');
    const unitIdx = findIdx('unidad', 'unit');
    const brandIdx = findIdx('marca', 'brand');
    const modelIdx = findIdx('modelo', 'model');
    const serialIdx = findIdx('serie', 'serial');
    const locIdx = findIdx('ubicacion', 'location');
    const respIdx = findIdx('responsable', 'responsible');
    const statusIdx = findIdx('estado', 'estatus', 'status');
    const notesIdx = findIdx('notas', 'notes');

    const parsed: ParsedCsvItem[] = rawRows
      .slice(0, 150)
      .map((r) => {
        const rawStatus = (statusIdx >= 0 ? r[statusIdx] : 'Disponible') || 'Disponible';
        const validStatus: InventoryItemDoc['status'] =
          rawStatus === 'En uso' || rawStatus === 'Mantenimiento' || rawStatus === 'Baja'
            ? rawStatus
            : 'Disponible';
        return {
          name: (r[nameIdx] || '').trim(),
          quantity: Math.max(0, Number((qtyIdx >= 0 ? r[qtyIdx] : '1') || 1)) || 1,
          category: (catIdx >= 0 ? r[catIdx] : 'Herramienta') || 'Herramienta',
          unit: (unitIdx >= 0 ? r[unitIdx] : 'pza') || 'pza',
          brand: brandIdx >= 0 ? r[brandIdx] || '' : '',
          model: modelIdx >= 0 ? r[modelIdx] || '' : '',
          serialNumber: serialIdx >= 0 ? r[serialIdx] || '' : '',
          location: (locIdx >= 0 ? r[locIdx] : 'Bodega General') || 'Bodega General',
          responsible: respIdx >= 0 ? r[respIdx] || '' : '',
          status: validStatus,
          notes: notesIdx >= 0 ? r[notesIdx] || '' : '',
        };
      })
      .filter((i) => i.name.length > 0);

    setCsvPreview(parsed);
    toast(`${parsed.length} artículos listos en vista previa (máx. 150 por lote).`, 'info');
  };

  const handleConfirmImport = async () => {
    if (csvPreview.length === 0) return;
    setImporting(true);
    try {
      const db = getDb();
      const folios = await reserveFolioSequence(
        'inventory_counters',
        'INV',
        csvPreview.length,
      );
      const visibleToEmails = mergeAdminEmails([email]);

      // Batches de máximo 50 artículos
      for (let i = 0; i < csvPreview.length; i += 50) {
        const chunk = csvPreview.slice(i, i + 50);
        const batch = writeBatch(db);
        chunk.forEach((item, offset) => {
          const folio = folios[i + offset];
          const itemRef = doc(collection(db, 'inventory_items'));
          batch.set(
            itemRef,
            stripUndefined({
              folio,
              ...item,
              visibleToEmails,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            }),
          );
          const movRef = doc(collection(db, 'inventory_movements'));
          batch.set(
            movRef,
            stripUndefined({
              itemId: itemRef.id,
              itemFolio: folio,
              itemName: item.name,
              movementType: 'Entrada',
              quantity: item.quantity,
              origin: 'Importación CSV',
              destination: item.location,
              responsible: item.responsible || email,
              notes: 'Alta inicial por importación masiva',
              createdByEmail: email,
              visibleToEmails,
              createdAt: serverTimestamp(),
            }),
          );
        });
        await batch.commit();
        trackWrite(chunk.length * 2);
      }

      invalidateCache(CACHE_KEY);
      invalidateCache('dashboard:');
      toast(`Importados ${csvPreview.length} artículos con folios INV-XXXX.`, 'success');
      setCsvPreview([]);
      setCsvModalOpen(false);
      await fetchData('force');
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    } finally {
      setImporting(false);
    }
  };

  const filtered = rows.filter((r) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      String(r.name).toLowerCase().includes(q) ||
      String(r.folio).toLowerCase().includes(q) ||
      String(r.category).toLowerCase().includes(q) ||
      String(r.location || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      <ModuleHeader
        title="Inventario y Herramientas"
        description="Alta rápida en 3 campos, movimientos inmutables e importación masiva CSV/Excel de hasta 150 artículos por lote."
        lastLoadedAt={lastLoadedAt}
        onRefresh={() => fetchData('force')}
        refreshing={loading}
        actions={
          <>
            <button type="button" onClick={handleDownloadTemplate} className="ea-btn-secondary">
              <Download className="w-3.5 h-3.5" />
              <span>Plantilla CSV</span>
            </button>
            <button type="button" onClick={handleExportCsv} className="ea-btn-secondary">
              <Download className="w-3.5 h-3.5" />
              <span>Exportar</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setCsvPreview([]);
                setCsvModalOpen(true);
              }}
              className="ea-btn-accent"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Importar CSV</span>
            </button>
            <button
              type="button"
              onClick={() => {
                resetForm();
                setModalOpen(true);
              }}
              className="ea-btn-primary"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Alta rápida</span>
            </button>
          </>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => fetchData('force')} />}

      <input
        className="ea-input sm:max-w-xs"
        placeholder="Buscar por folio, artículo, categoría…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />

      {loading ? (
        <LoadingRows cols={6} rows={5} />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="Inventario vacío"
          description="Agrega tu primera herramienta manualmente o importa un lote CSV de hasta 150 filas."
        />
      ) : (
        <>
          <div className="ea-card overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className="ea-th">Folio</th>
                  <th className="ea-th">Artículo / Detalles</th>
                  <th className="ea-th">Categoría</th>
                  <th className="ea-th text-right">Cantidad</th>
                  <th className="ea-th">Ubicación</th>
                  <th className="ea-th">Estado</th>
                  <th className="ea-th text-right">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((item) => (
                  <tr key={item.id} className="hover:bg-[#F7F7F7] dark:hover:bg-[#242424]">
                    <td className="ea-td font-mono text-[#1A1A1A] dark:text-[#E5E5E5]">
                      {item.folio}
                    </td>
                    <td className="ea-td">
                      <div className="font-semibold">{item.name}</div>
                      <div className="text-[11px] text-[#7A7A7A] dark:text-[#8A8A8A]">
                        {[item.brand, item.model, item.serialNumber].filter(Boolean).join(' · ') ||
                          'Sin detalles adicionales'}
                      </div>
                    </td>
                    <td className="ea-td text-xs">{item.category}</td>
                    <td className="ea-td text-right font-mono tabular-nums">
                      {item.quantity} {item.unit || ''}
                    </td>
                    <td className="ea-td text-xs">{item.location || '—'}</td>
                    <td className="ea-td">
                      <StatusText label={item.status} tone={statusToneFor(item.status)} />
                    </td>
                    <td className="ea-td text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => {
                          setEditing(item);
                          setForm({
                            name: item.name,
                            quantity: item.quantity,
                            category: item.category,
                            unit: item.unit || 'pza',
                            brand: item.brand || '',
                            model: item.model || '',
                            serialNumber: item.serialNumber || '',
                            location: item.location || '',
                            responsible: item.responsible || '',
                            status: item.status,
                            notes: item.notes || '',
                          });
                          setShowDetails(true);
                          setModalOpen(true);
                        }}
                        className="ea-btn-secondary !px-2 !py-1.5 mr-1"
                        title="Editar"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMovTarget(item);
                          setMovType('Traslado a obra');
                          setMovQty(1);
                        }}
                        className="ea-btn-secondary !px-2 !py-1.5"
                        title="Registrar movimiento"
                      >
                        <ArrowLeftRight className="w-3.5 h-3.5" />
                      </button>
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

      {/* Modal Alta Rápida / Edición */}
      <Modal
        open={modalOpen}
        title={editing ? `Editar ${editing.folio}` : 'Alta rápida de inventario'}
        subtitle="Solo 3 campos obligatorios: Nombre, Cantidad y Categoría."
        onClose={() => setModalOpen(false)}
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="ea-label">Nombre</label>
              <input
                className="ea-input"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Ej. Nivel láser verde"
              />
            </div>
            <div>
              <label className="ea-label">Cantidad</label>
              <input
                type="number"
                min="0"
                className="ea-input font-mono"
                value={form.quantity}
                onChange={(e) => setForm({ ...form, quantity: Number(e.target.value) })}
              />
            </div>
            <div className="sm:col-span-2">
              <label className="ea-label">Categoría</label>
              <input
                className="ea-input"
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
              />
            </div>
            <div className="flex items-end pb-1">
              <button
                type="button"
                onClick={() => setShowDetails((s) => !s)}
                className="text-xs text-[#1A1A1A] dark:text-[#E5E5E5] hover:underline cursor-pointer"
              >
                {showDetails ? 'Ocultar detalles opcionales' : '+ Detalles opcionales'}
              </button>
            </div>
          </div>

          {showDetails && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-3 border-t border-[#EAEAEA] dark:border-[#2A2A2A]">
              <div>
                <label className="ea-label">Unidad</label>
                <input
                  className="ea-input"
                  value={form.unit}
                  onChange={(e) => setForm({ ...form, unit: e.target.value })}
                />
              </div>
              <div>
                <label className="ea-label">Marca</label>
                <input
                  className="ea-input"
                  value={form.brand}
                  onChange={(e) => setForm({ ...form, brand: e.target.value })}
                />
              </div>
              <div>
                <label className="ea-label">Modelo</label>
                <input
                  className="ea-input"
                  value={form.model}
                  onChange={(e) => setForm({ ...form, model: e.target.value })}
                />
              </div>
              <div>
                <label className="ea-label">No. Serie</label>
                <input
                  className="ea-input font-mono"
                  value={form.serialNumber}
                  onChange={(e) => setForm({ ...form, serialNumber: e.target.value })}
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
                <label className="ea-label">Estado</label>
                <select
                  className="ea-input"
                  value={form.status}
                  onChange={(e) =>
                    setForm({ ...form, status: e.target.value as InventoryItemDoc['status'] })
                  }
                >
                  <option value="Disponible">Disponible</option>
                  <option value="En uso">En uso</option>
                  <option value="Mantenimiento">Mantenimiento</option>
                  <option value="Baja">Baja</option>
                </select>
              </div>
              <div className="col-span-2 sm:col-span-3">
                <label className="ea-label">Responsable / Notas</label>
                <input
                  className="ea-input"
                  value={form.responsible}
                  onChange={(e) => setForm({ ...form, responsible: e.target.value })}
                  placeholder="Responsable"
                />
              </div>
            </div>
          )}

          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="ea-btn-secondary">
              Cancelar
            </button>
            {!editing && (
              <button type="button" onClick={() => void saveItem(true)} className="ea-btn-accent">
                Guardar y agregar otra
              </button>
            )}
            <button type="button" onClick={() => void saveItem(false)} className="ea-btn-primary">
              Guardar
            </button>
          </div>
        </div>
      </Modal>

      {/* Modal Movimiento */}
      <Modal
        open={Boolean(movTarget)}
        title={`Movimiento · ${movTarget?.folio || ''}`}
        subtitle={movTarget?.name}
        onClose={() => setMovTarget(null)}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleRegisterMovement} className="space-y-4">
          <div>
            <label className="ea-label">Tipo de movimiento</label>
            <select
              className="ea-input"
              value={movType}
              onChange={(e) => setMovType(e.target.value as InventoryMovementType)}
            >
              {MOVEMENT_TYPES.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="ea-label">Cantidad</label>
            <input
              type="number"
              min="1"
              className="ea-input font-mono"
              value={movQty}
              onChange={(e) => setMovQty(Number(e.target.value))}
            />
          </div>
          <div>
            <label className="ea-label">Destino / Obra</label>
            <input
              className="ea-input"
              value={movDest}
              onChange={(e) => setMovDest(e.target.value)}
            />
          </div>
          <div>
            <label className="ea-label">Notas</label>
            <input
              className="ea-input"
              value={movNotes}
              onChange={(e) => setMovNotes(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setMovTarget(null)} className="ea-btn-secondary">
              Cancelar
            </button>
            <button type="submit" className="ea-btn-primary">
              Registrar
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Importación Masiva CSV */}
      <Modal
        open={csvModalOpen}
        title="Importación masiva CSV / Excel"
        subtitle="Acepta comas (,), punto y coma (;) o tabulación. Máximo 150 filas por lote con reserva atómica de folios INV-XXXX."
        onClose={() => setCsvModalOpen(false)}
        maxWidth="max-w-3xl"
      >
        <div className="space-y-4">
          <label className="ea-btn-secondary cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            <span>Seleccionar archivo .csv / .tsv</span>
            <input
              type="file"
              accept=".csv,.tsv,.txt"
              className="hidden"
              onChange={(e) => void handleCsvFile(e.target.files?.[0])}
            />
          </label>

          {csvPreview.length > 0 && (
            <>
              <div className="ea-card max-h-64 overflow-y-auto overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr>
                      <th className="ea-th">Nombre</th>
                      <th className="ea-th">Cant.</th>
                      <th className="ea-th">Categoría</th>
                      <th className="ea-th">Ubicación</th>
                      <th className="ea-th">Estado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {csvPreview.slice(0, 30).map((item, i) => (
                      <tr key={i}>
                        <td className="ea-td font-semibold">{item.name}</td>
                        <td className="ea-td font-mono">{item.quantity}</td>
                        <td className="ea-td">{item.category}</td>
                        <td className="ea-td">{item.location}</td>
                        <td className="ea-td">{item.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-xs text-[#666666] dark:text-[#A3A3A3]">
                Mostrando {Math.min(30, csvPreview.length)} de {csvPreview.length} artículos detectados.
              </p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCsvModalOpen(false)}
                  className="ea-btn-secondary"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={handleConfirmImport}
                  disabled={importing}
                  className="ea-btn-primary"
                >
                  {importing ? 'Importando lotes…' : `Confirmar importación (${csvPreview.length})`}
                </button>
              </div>
            </>
          )}
        </div>
      </Modal>
    </div>
  );
}
