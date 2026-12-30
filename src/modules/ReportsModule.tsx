import { useState } from 'react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { Download, Printer, CloudUpload } from 'lucide-react';
import { useAuth } from '@/src/context/AuthContext';
import { useToast } from '@/src/context/ToastContext';
import { getDb } from '@/src/services/firebase';
import { getCached } from '@/src/services/firestoreCache';
import { trackRead } from '@/src/services/quotaTracker';
import { buildCsv, downloadTextFile } from '@/src/services/csvUtils';
import { extractFirestoreError, todayIso } from '@/src/services/firestoreHelpers';
import { DROPBOX_ROOT, dropboxEnsureFolder, dropboxUploadAndShare, isDropboxConnected } from '@/src/services/dropbox';
import { ModuleHeader } from '@/src/components/ui/Primitives';

interface ReportDefinition {
  id: string;
  title: string;
  description: string;
  collectionName: string;
  cacheKey: string;
  headers: string[];
  mapRow: (d: Record<string, unknown>) => unknown[];
}

const REPORTS: ReportDefinition[] = [
  {
    id: 'obras',
    title: 'Obras y Presupuestos',
    description: 'Código, cliente, sector, avance programado vs real, presupuesto y ejercido MXN.',
    collectionName: 'projects',
    cacheKey: 'projects:list',
    headers: ['Codigo', 'Nombre', 'Cliente', 'Sector', 'Estatus', 'Avance_Prog', 'Avance_Real', 'Presupuesto_MXN', 'Ejercido_MXN'],
    mapRow: (d) => [d.code, d.name, d.client, d.sector, d.status, d.plannedProgress, d.realProgress, d.budgetMxn, d.spentMxn],
  },
  {
    id: 'compras',
    title: 'Compras y Facturación',
    description: 'Folios CMP-XXXX, proveedor, monto, método de pago y estatus de factura.',
    collectionName: 'purchases',
    cacheKey: 'purchases:list',
    headers: ['Folio', 'Fecha', 'Proveedor', 'Obra', 'Concepto', 'Monto_MXN', 'Metodo', 'Estatus', 'Factura', 'Folio_Factura'],
    mapRow: (d) => [d.folio, d.purchaseDate, d.supplierName, d.projectName, d.concept, d.amountMxn, d.paymentMethod, d.status, d.invoiceStatus, d.invoiceFolio || ''],
  },
  {
    id: 'cxp',
    title: 'Cuentas por Pagar',
    description: 'Saldos pendientes, pagados y vencimientos por proveedor y obra.',
    collectionName: 'accounts_payable',
    cacheKey: 'payables:list',
    headers: ['Folio', 'Proveedor', 'Obra', 'Concepto', 'Total_MXN', 'Pagado_MXN', 'Vencimiento', 'Estatus'],
    mapRow: (d) => [d.folio, d.supplierName, d.projectName, d.concept, d.totalAmountMxn, d.paidAmountMxn, d.dueDate, d.status],
  },
  {
    id: 'nomina',
    title: 'Nómina, Préstamos y Descuentos',
    description: 'Base salarial, extras, abono de préstamo, otros descuentos y neto a pagar.',
    collectionName: 'payroll_records',
    cacheKey: 'payroll:list',
    headers: ['Trabajador', 'Obra', 'Semana', 'Base_MXN', 'Extras_MXN', 'Prestamo_Desc', 'Otros_Desc', 'Notas_Desc', 'Neto_MXN', 'Estatus'],
    mapRow: (d) => [d.workerName, d.projectName, d.weekStart, d.baseSalaryMxn, d.overtimePayMxn, d.loansDeductionMxn, d.otherDeductionsMxn, d.discountNotes || '', d.totalToPayMxn, d.status],
  },
  {
    id: 'personal',
    title: 'Personal y Estatus IMSS',
    description: 'Directorio de trabajadores, puesto, sueldo semanal, NSS, sangre y emergencia.',
    collectionName: 'workers',
    cacheKey: 'workers:list',
    headers: ['Nombre', 'Telefono', 'Puesto', 'Obra', 'Sueldo_Semanal', 'IMSS', 'NSS', 'Sangre', 'Emergencia_Nombre', 'Emergencia_Tel', 'Activo'],
    mapRow: (d) => [d.fullName, d.phone, d.position, d.assignedProject, d.weeklySalaryMxn, d.imssStatus || 'Sin registrar', d.nss || '', d.bloodType || '', d.emergencyContactName || '', d.emergencyContactPhone || '', d.active === false ? 'NO' : 'SI'],
  },
  {
    id: 'inventario',
    title: 'Inventario y Herramientas',
    description: 'Folios INV-XXXX, cantidad, marca, serie, ubicación y estado actual.',
    collectionName: 'inventory_items',
    cacheKey: 'inventory:list',
    headers: ['Folio', 'Nombre', 'Cantidad', 'Categoria', 'Marca', 'Modelo', 'Serie', 'Ubicacion', 'Responsable', 'Estado'],
    mapRow: (d) => [d.folio, d.name, d.quantity, d.category, d.brand || '', d.model || '', d.serialNumber || '', d.location || '', d.responsible || '', d.status],
  },
];

export function ReportsModule() {
  const { email } = useAuth();
  const { toast } = useToast();
  const [busyId, setBusyId] = useState<string | null>(null);

  const generateCsv = async (rep: ReportDefinition, uploadToDropbox: boolean) => {
    setBusyId(`${rep.id}:${uploadToDropbox ? 'dbx' : 'dl'}`);
    try {
      let rows: Record<string, unknown>[] = [];
      const cached = getCached<Record<string, unknown>[]>(rep.cacheKey);
      if (cached && cached.data.length > 0) {
        rows = cached.data;
      } else {
        const snap = await getDocs(
          query(
            collection(getDb(), rep.collectionName),
            where('visibleToEmails', 'array-contains', email),
            limit(50),
          ),
        );
        trackRead(snap.size);
        rows = snap.docs.map((d) => d.data());
      }

      const csv = buildCsv(rep.headers, rows.map(rep.mapRow));
      const filename = `EA_${rep.id}_${todayIso()}.csv`;

      if (uploadToDropbox) {
        if (!isDropboxConnected()) {
          toast('Conecta Dropbox primero para guardar copias en la nube.', 'info');
          return;
        }
        await dropboxEnsureFolder(`${DROPBOX_ROOT}/06_Reportes_y_Exportaciones`);
        await dropboxUploadAndShare(
          `${DROPBOX_ROOT}/06_Reportes_y_Exportaciones/${filename}`,
          csv,
          'overwrite',
        );
        toast(`${filename} guardado en Dropbox (06_Reportes_y_Exportaciones).`, 'success');
      } else {
        downloadTextFile(filename, csv);
        toast(`Descargado ${filename} (${rows.length} filas).`, 'success');
      }
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <ModuleHeader
        title="Reportes Exportables"
        description="Genera archivos CSV compatibles con Excel (UTF-8 BOM) o respalda copias en Dropbox reutilizando los datos en caché para ahorrar lecturas."
        actions={
          <button type="button" onClick={() => window.print()} className="ea-btn-secondary no-print">
            <Printer className="w-3.5 h-3.5" />
            <span>Imprimir / PDF</span>
          </button>
        }
      />

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {REPORTS.map((rep) => (
          <article key={rep.id} className="ea-card p-5 flex flex-col justify-between gap-4">
            <div>
              <h2 className="font-display text-2xl font-semibold">{rep.title}</h2>
              <p className="text-xs text-[#666666] dark:text-[#A3A3A3] mt-1.5 leading-relaxed">
                {rep.description}
              </p>
            </div>
            <div className="flex flex-wrap gap-2 pt-2 border-t border-[#EAEAEA] dark:border-[#2A2A2A]">
              <button
                type="button"
                onClick={() => void generateCsv(rep, false)}
                disabled={busyId !== null}
                className="ea-btn-primary flex-1"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{busyId === `${rep.id}:dl` ? 'Exportando…' : 'CSV / Excel'}</span>
              </button>
              <button
                type="button"
                onClick={() => void generateCsv(rep, true)}
                disabled={busyId !== null}
                className="ea-btn-secondary"
                title="Guardar copia en Dropbox"
              >
                <CloudUpload className="w-3.5 h-3.5" />
                <span>Dropbox</span>
              </button>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
