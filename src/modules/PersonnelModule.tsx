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
  writeBatch,
} from 'firebase/firestore';
import { Plus, Phone, Edit3, CheckCircle2, BadgeDollarSign, Paperclip } from 'lucide-react';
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
import {
  buildEntityFolderPath,
  buildSafeMonthFolder,
  DROPBOX_ROOT,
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
  StatusText,
  statusToneFor,
} from '@/src/components/ui/Primitives';
import type {
  AttendanceDayEntry,
  AttendanceDayStatus,
  AttendanceRecordDoc,
  DropboxAttachment,
  ImssStatus,
  PayrollRecordDoc,
  PayType,
  WorkerDoc,
} from '@/src/types/ea';

type PersonnelTab = 'workers' | 'attendance' | 'payroll' | 'discounts';

const DAYS: AttendanceDayEntry['day'][] = ['Lun', 'Mar', 'Mie', 'Jue', 'Vie', 'Sab'];

function calcPayrollTotal(rec: {
  baseSalaryMxn: number;
  overtimePayMxn: number;
  adjustmentsMxn: number;
  lateDeductionMxn: number;
  loansDeductionMxn: number;
  otherDeductionsMxn: number;
}): number {
  return Math.max(
    0,
    Number(rec.baseSalaryMxn || 0) +
      Number(rec.overtimePayMxn || 0) +
      Number(rec.adjustmentsMxn || 0) -
      Number(rec.lateDeductionMxn || 0) -
      Number(rec.loansDeductionMxn || 0) -
      Number(rec.otherDeductionsMxn || 0),
  );
}

export function PersonnelModule() {
  const { email, userDoc } = useAuth();
  const { toast } = useToast();
  const [tab, setTab] = useState<PersonnelTab>('workers');
  const [workers, setWorkers] = useState<WorkerDoc[]>([]);
  const [attendance, setAttendance] = useState<AttendanceRecordDoc[]>([]);
  const [payroll, setPayroll] = useState<PayrollRecordDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastLoadedAt, setLastLoadedAt] = useState<number | null>(null);

  // Worker modal
  const [workerModal, setWorkerModal] = useState(false);
  const [editingWorker, setEditingWorker] = useState<WorkerDoc | null>(null);
  const [wForm, setWForm] = useState({
    fullName: '',
    phone: '',
    position: '',
    specialty: '',
    weeklySalaryMxn: 0,
    payType: 'Semanal' as PayType,
    assignedProject: '',
    active: true,
    nss: '',
    imssStatus: 'Sin registrar' as ImssStatus,
    bloodType: '',
    curp: '',
    emergencyContactName: '',
    emergencyContactPhone: '',
    emergencyContactRelation: '',
  });
  const [workerAttachments, setWorkerAttachments] = useState<DropboxAttachment[]>([]);
  const [workerPendingFiles, setWorkerPendingFiles] = useState<File[]>([]);

  // Payroll / Discount edit modal
  const [payModal, setPayModal] = useState<PayrollRecordDoc | null>(null);
  const [payAttachments, setPayAttachments] = useState<DropboxAttachment[]>([]);
  const [payFolderType, setPayFolderType] = useState<'Nominas_y_Descuentos' | 'Prestamos_Transferencias'>('Nominas_y_Descuentos');
  const [pForm, setPForm] = useState({
    overtimeHours: 0,
    overtimePayMxn: 0,
    adjustmentsMxn: 0,
    lateDeductionMxn: 0,
    previousLoanBalanceMxn: 0,
    newLoanThisWeekMxn: 0,
    loansDeductionMxn: 0,
    otherDeductionsMxn: 0,
    discountNotes: '',
  });

  const loadAll = useCallback(
    async (force = false) => {
      if (!email) return;
      if (!force) {
        const wHit = getCached<WorkerDoc[]>('workers:list');
        const pHit = getCached<PayrollRecordDoc[]>('payroll:list');
        const aHit = getCached<AttendanceRecordDoc[]>('attendance:list');
        if (wHit && pHit && aHit) {
          setWorkers(wHit.data);
          setPayroll(pHit.data);
          setAttendance(aHit.data);
          setLastLoadedAt(wHit.fetchedAt);
          setLoading(false);
          return;
        }
      }
      setLoading(true);
      setError(null);
      try {
        const db = getDb();
        const [wS, aS, pS] = await Promise.all([
          getDocs(
            query(
              collection(db, 'workers'),
              where('visibleToEmails', 'array-contains', email),
              limit(50),
            ),
          ),
          getDocs(
            query(
              collection(db, 'attendance_records'),
              where('visibleToEmails', 'array-contains', email),
              limit(50),
            ),
          ),
          getDocs(
            query(
              collection(db, 'payroll_records'),
              where('visibleToEmails', 'array-contains', email),
              limit(50),
            ),
          ),
        ]);
        trackRead(wS.size + aS.size + pS.size);
        const wList = wS.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<WorkerDoc, 'id'>) }))
          .sort((a, b) => a.fullName.localeCompare(b.fullName));
        const aList = aS.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<AttendanceRecordDoc, 'id'>),
        }));
        const pList = pS.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<PayrollRecordDoc, 'id'>),
        }));

        setWorkers(wList);
        setAttendance(aList);
        setPayroll(pList);
        setCached('workers:list', wList);
        setCached('attendance:list', aList);
        setCached('payroll:list', pList);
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
    void loadAll(false);
  }, [loadAll]);

  const openNewWorker = () => {
    setEditingWorker(null);
    setWForm({
      fullName: '',
      phone: '',
      position: '',
      specialty: '',
      weeklySalaryMxn: 0,
      payType: 'Semanal',
      assignedProject: '',
      active: true,
      nss: '',
      imssStatus: 'Sin registrar',
      bloodType: '',
      curp: '',
      emergencyContactName: '',
      emergencyContactPhone: '',
      emergencyContactRelation: '',
    });
    setWorkerAttachments([]);
    setWorkerPendingFiles([]);
    setWorkerModal(true);
  };

  const openEditWorker = (w: WorkerDoc) => {
    setEditingWorker(w);
    setWForm({
      fullName: w.fullName || '',
      phone: w.phone || '',
      position: w.position || '',
      specialty: w.specialty || '',
      weeklySalaryMxn: Number(w.weeklySalaryMxn || 0),
      payType: w.payType || 'Semanal',
      assignedProject: w.assignedProject || '',
      active: w.active !== false,
      nss: w.nss || '',
      imssStatus: w.imssStatus || 'Sin registrar',
      bloodType: w.bloodType || '',
      curp: w.curp || '',
      emergencyContactName: w.emergencyContactName || '',
      emergencyContactPhone: w.emergencyContactPhone || '',
      emergencyContactRelation: w.emergencyContactRelation || '',
    });
    setWorkerAttachments(w.attachments || []);
    setWorkerPendingFiles([]);
    setWorkerModal(true);
  };

  const handleSaveWorker = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const db = getDb();
      const visibleToEmails = mergeAdminEmails([email]);
      const nextWorkerAttachments = [...workerAttachments];
      if (!editingWorker && workerPendingFiles.length > 0) {
        if (isDropboxConnected()) {
          const wFolder = buildEntityFolderPath(
            '05_Personal_y_Nomina/Altas_IMSS_Expedientes',
            wForm.fullName.trim() || 'Trabajador',
          );
          for (const file of workerPendingFiles) {
            const att = await uploadDropboxAttachment(wFolder, file, email);
            nextWorkerAttachments.push(att);
          }
        } else {
          toast('Trabajador guardado sin adjuntos porque Dropbox no está conectado.', 'info');
        }
      }

      const payload = stripUndefined({
        ...wForm,
        fullName: wForm.fullName.trim(),
        phone: wForm.phone.trim(),
        position: wForm.position.trim(),
        specialty: wForm.specialty.trim(),
        weeklySalaryMxn: Math.max(0, Number(wForm.weeklySalaryMxn || 0)),
        assignedProject: wForm.assignedProject.trim(),
        nss: wForm.nss.trim(),
        bloodType: wForm.bloodType.trim(),
        curp: wForm.curp.trim().toUpperCase(),
        emergencyContactName: wForm.emergencyContactName.trim(),
        emergencyContactPhone: wForm.emergencyContactPhone.trim(),
        emergencyContactRelation: wForm.emergencyContactRelation.trim(),
        ...(editingWorker || nextWorkerAttachments.length > 0
          ? { attachments: nextWorkerAttachments }
          : {}),
        visibleToEmails,
        ...(editingWorker ? {} : { createdAt: serverTimestamp() }),
        updatedAt: serverTimestamp(),
      });

      if (editingWorker) {
        const batch = writeBatch(db);
        batch.set(doc(db, 'workers', editingWorker.id), payload, { merge: true });
        let ops = 1;

        // Sincronizar nombre, puesto, obra y recálculo salarial en asistencia y nómina
        attendance
          .filter((a) => a.workerId === editingWorker.id)
          .forEach((a) => {
            if (ops >= 48) return;
            batch.set(
              doc(db, 'attendance_records', a.id),
              {
                workerName: wForm.fullName.trim(),
                position: wForm.position.trim(),
                projectName: wForm.assignedProject.trim(),
                updatedAt: serverTimestamp(),
              },
              { merge: true },
            );
            ops++;
          });

        payroll
          .filter((p) => p.workerId === editingWorker.id && p.status !== 'Pagada')
          .forEach((p) => {
            if (ops >= 48) return;
            const dailyRate = Number(wForm.weeklySalaryMxn || 0) / 6;
            const newBase = Math.round(dailyRate * Number(p.daysWorked || 0));
            const newTotal = calcPayrollTotal({
              baseSalaryMxn: newBase,
              overtimePayMxn: p.overtimePayMxn,
              adjustmentsMxn: p.adjustmentsMxn,
              lateDeductionMxn: p.lateDeductionMxn,
              loansDeductionMxn: p.loansDeductionMxn,
              otherDeductionsMxn: p.otherDeductionsMxn,
            });
            batch.set(
              doc(db, 'payroll_records', p.id),
              {
                workerName: wForm.fullName.trim(),
                position: wForm.position.trim(),
                specialty: wForm.specialty.trim(),
                projectName: wForm.assignedProject.trim(),
                baseSalaryMxn: newBase,
                totalToPayMxn: newTotal,
                updatedAt: serverTimestamp(),
              },
              { merge: true },
            );
            ops++;
          });

        await batch.commit();
        trackWrite(ops);
        toast(`Expediente actualizado y sincronizado (${ops} registros).`, 'success');
      } else {
        await addDoc(collection(db, 'workers'), payload);
        trackWrite(1);
        toast(`Trabajador ${wForm.fullName} registrado.`, 'success');
      }

      invalidateCache('workers:');
      invalidateCache('attendance:');
      invalidateCache('payroll:');
      invalidateCache('dashboard:');
      setWorkerModal(false);
      await loadAll(true);
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    }
  };

  const handleToggleDay = async (rec: AttendanceRecordDoc, dayIdx: number, nextStatus: AttendanceDayStatus) => {
    try {
      const nextDays = DAYS.map((d, i) => {
        const existing = rec.weeklyDays?.[i] || { day: d, status: 'DIA_TRABAJADO' as AttendanceDayStatus };
        return i === dayIdx ? { ...existing, day: d, status: nextStatus } : { ...existing, day: d };
      });
      const daysWorked = nextDays.reduce((sum, d) => {
        if (d.status === 'DIA_TRABAJADO' || d.status === 'RETARDO') return sum + 1;
        if (d.status === 'MEDIO_DIA') return sum + 0.5;
        return sum;
      }, 0);
      const lateCount = nextDays.filter((d) => d.status === 'RETARDO').length;

      await setDoc(
        doc(getDb(), 'attendance_records', rec.id),
        { weeklyDays: nextDays, daysWorked, lateCount, updatedAt: serverTimestamp() },
        { merge: true },
      );
      trackWrite(1);
      setAttendance((prev) =>
        prev.map((a) =>
          a.id === rec.id ? { ...a, weeklyDays: nextDays, daysWorked, lateCount } : a,
        ),
      );
      toast(`Asistencia actualizada (${daysWorked} días).`, 'success');
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    }
  };

  const handleGenerateWeekPayroll = async () => {
    const activeWorkers = workers.filter((w) => w.active !== false);
    if (activeWorkers.length === 0) {
      toast('No hay personal activo para generar nómina.', 'info');
      return;
    }
    try {
      const db = getDb();
      const batch = writeBatch(db);
      const weekStart = todayIso();
      let count = 0;
      for (const w of activeWorkers.slice(0, 45)) {
        const ref = doc(collection(db, 'payroll_records'));
        batch.set(ref, {
          workerId: w.id,
          workerName: w.fullName,
          position: w.position,
          specialty: w.specialty,
          projectName: w.assignedProject,
          weekStart,
          payType: w.payType,
          daysWorked: 6,
          baseSalaryMxn: Number(w.weeklySalaryMxn || 0),
          overtimeHours: 0,
          overtimePayMxn: 0,
          adjustmentsMxn: 0,
          lateDeductionMxn: 0,
          previousLoanBalanceMxn: 0,
          newLoanThisWeekMxn: 0,
          loansDeductionMxn: 0,
          otherDeductionsMxn: 0,
          discountNotes: '',
          totalToPayMxn: Number(w.weeklySalaryMxn || 0),
          status: 'Por autorizar',
          loanHistory: [],
          visibleToEmails: mergeAdminEmails([email]),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        count++;
      }
      await batch.commit();
      trackWrite(count);
      invalidateCache('payroll:');
      toast(`Nómina semanal generada para ${count} trabajadores.`, 'success');
      await loadAll(true);
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    }
  };

  const openPayrollEdit = (rec: PayrollRecordDoc) => {
    setPayModal(rec);
    setPayAttachments(rec.attachments || []);
    setPayFolderType(
      Number(rec.newLoanThisWeekMxn || 0) > 0 || Number(rec.loansDeductionMxn || 0) > 0
        ? 'Prestamos_Transferencias'
        : 'Nominas_y_Descuentos',
    );
    setPForm({
      overtimeHours: Number(rec.overtimeHours || 0),
      overtimePayMxn: Number(rec.overtimePayMxn || 0),
      adjustmentsMxn: Number(rec.adjustmentsMxn || 0),
      lateDeductionMxn: Number(rec.lateDeductionMxn || 0),
      previousLoanBalanceMxn: Number(rec.previousLoanBalanceMxn || 0),
      newLoanThisWeekMxn: Number(rec.newLoanThisWeekMxn || 0),
      loansDeductionMxn: Number(rec.loansDeductionMxn || 0),
      otherDeductionsMxn: Number(rec.otherDeductionsMxn || 0),
      discountNotes: rec.discountNotes || '',
    });
  };

  const handleSavePayroll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payModal) return;
    const clampedOther = Math.min(1_000_000, Math.max(0, Number(pForm.otherDeductionsMxn || 0)));
    const totalToPayMxn = calcPayrollTotal({
      baseSalaryMxn: payModal.baseSalaryMxn,
      overtimePayMxn: pForm.overtimePayMxn,
      adjustmentsMxn: pForm.adjustmentsMxn,
      lateDeductionMxn: pForm.lateDeductionMxn,
      loansDeductionMxn: pForm.loansDeductionMxn,
      otherDeductionsMxn: clampedOther,
    });
    try {
      await setDoc(
        doc(getDb(), 'payroll_records', payModal.id),
        {
          overtimeHours: Math.max(0, Number(pForm.overtimeHours || 0)),
          overtimePayMxn: Math.max(0, Number(pForm.overtimePayMxn || 0)),
          adjustmentsMxn: Number(pForm.adjustmentsMxn || 0),
          lateDeductionMxn: Math.max(0, Number(pForm.lateDeductionMxn || 0)),
          previousLoanBalanceMxn: Math.max(0, Number(pForm.previousLoanBalanceMxn || 0)),
          newLoanThisWeekMxn: Math.max(0, Number(pForm.newLoanThisWeekMxn || 0)),
          loansDeductionMxn: Math.max(0, Number(pForm.loansDeductionMxn || 0)),
          otherDeductionsMxn: clampedOther,
          discountNotes: pForm.discountNotes.trim().slice(0, 500),
          attachments: payAttachments,
          totalToPayMxn,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
      trackWrite(1);
      await logAuditEvent({
        module: 'NOMINA',
        action: 'EDITAR_NOMINA_DESCUENTO',
        entityId: payModal.id,
        summary: `Nómina de ${payModal.workerName} actualizada · Total ${formatMxn(totalToPayMxn)}`,
        actorEmail: email,
        actorName: userDoc?.fullName,
      });
      invalidateCache('payroll:');
      setPayModal(null);
      toast(`Nómina actualizada: ${formatMxn(totalToPayMxn)}.`, 'success');
      await loadAll(true);
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    }
  };

  const handlePayrollStatus = async (
    rec: PayrollRecordDoc,
    nextStatus: 'Autorizada' | 'Pagada',
  ) => {
    try {
      await setDoc(
        doc(getDb(), 'payroll_records', rec.id),
        { status: nextStatus, updatedAt: serverTimestamp() },
        { merge: true },
      );
      trackWrite(1);
      invalidateCache('payroll:');
      toast(`${rec.workerName}: ${nextStatus}.`, 'success');
      await loadAll(true);
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    }
  };

  return (
    <div className="space-y-6">
      <ModuleHeader
        title="Personal, Asistencia, Nómina y Descuentos"
        description="Expediente completo con IMSS y contacto de emergencia, asistencia semanal editable, préstamos y descuentos con recálculo automático."
        lastLoadedAt={lastLoadedAt}
        onRefresh={() => loadAll(true)}
        refreshing={loading}
        actions={
          <div className="flex gap-2">
            {tab === 'payroll' && (
              <button type="button" onClick={handleGenerateWeekPayroll} className="ea-btn-secondary">
                <BadgeDollarSign className="w-3.5 h-3.5" />
                <span>Generar semana</span>
              </button>
            )}
            <button type="button" onClick={openNewWorker} className="ea-btn-primary">
              <Plus className="w-3.5 h-3.5" />
              <span>Alta de trabajador</span>
            </button>
          </div>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => loadAll(true)} />}

      <SegmentedTabs<PersonnelTab>
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'workers', label: 'Expedientes e IMSS', count: workers.length },
          { id: 'attendance', label: 'Asistencia Semanal', count: attendance.length },
          { id: 'payroll', label: 'Nómina y Préstamos', count: payroll.length },
          {
            id: 'discounts',
            label: 'Descuentos',
            count: payroll.filter((p) => Number(p.otherDeductionsMxn || 0) > 0).length,
          },
        ]}
      />

      {loading ? (
        <LoadingRows cols={6} rows={5} />
      ) : tab === 'workers' ? (
        workers.length === 0 ? (
          <EmptyState
            title="Sin personal registrado"
            description="Da de alta al primer trabajador con su expediente IMSS y contacto de emergencia."
          />
        ) : (
          <div className="ea-card overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className="ea-th">Trabajador</th>
                  <th className="ea-th">Puesto / Obra</th>
                  <th className="ea-th">IMSS / NSS</th>
                  <th className="ea-th">Contacto emergencia</th>
                  <th className="ea-th text-right">Salario</th>
                  <th className="ea-th">Estado</th>
                  <th className="ea-th text-right">Editar</th>
                </tr>
              </thead>
              <tbody>
                {workers.map((w) => (
                  <tr key={w.id} className="hover:bg-[#F7F7F7] dark:hover:bg-[#242424]">
                    <td className="ea-td">
                      <div className="font-semibold flex items-center gap-1.5">
                        <span>{w.fullName}</span>
                        {(w.attachments?.length || 0) > 0 && (
                          <span className="inline-flex items-center gap-0.5 font-mono text-[10px] text-[#666666] dark:text-[#A3A3A3]">
                            <Paperclip className="w-3 h-3" />
                            {w.attachments?.length}
                          </span>
                        )}
                      </div>
                      {w.phone ? (
                        <a
                          href={`tel:${w.phone}`}
                          className="inline-flex items-center gap-1 font-mono text-[11px] text-[#1A1A1A] dark:text-[#E5E5E5] hover:underline"
                        >
                          <Phone className="w-3 h-3" />
                          <span>{w.phone}</span>
                        </a>
                      ) : (
                        <span className="text-[11px] text-[#7A7A7A]">Sin teléfono</span>
                      )}
                    </td>
                    <td className="ea-td">
                      <div>{w.position}</div>
                      <div className="text-[11px] text-[#7A7A7A] dark:text-[#8A8A8A]">
                        {w.specialty} · {w.assignedProject || 'General'}
                      </div>
                    </td>
                    <td className="ea-td">
                      <StatusText
                        label={w.imssStatus || 'Sin registrar'}
                        tone={statusToneFor(w.imssStatus || 'Sin registrar')}
                      />
                      <div className="font-mono text-[10px] text-[#7A7A7A] dark:text-[#8A8A8A]">
                        {w.nss || '—'} {w.bloodType ? `· ${w.bloodType}` : ''}
                      </div>
                    </td>
                    <td className="ea-td text-[11px]">
                      <div>
                        {w.emergencyContactName || '—'}
                        {w.emergencyContactRelation ? ` (${w.emergencyContactRelation})` : ''}
                      </div>
                      {w.emergencyContactPhone && (
                        <a
                          href={`tel:${w.emergencyContactPhone}`}
                          className="font-mono text-[#1A1A1A] dark:text-[#E5E5E5] hover:underline"
                        >
                          {w.emergencyContactPhone}
                        </a>
                      )}
                    </td>
                    <td className="ea-td text-right font-mono tabular-nums">
                      <div>{formatMxn(w.weeklySalaryMxn)}</div>
                      <div className="text-[10px] text-[#7A7A7A]">{w.payType}</div>
                    </td>
                    <td className="ea-td">
                      <StatusText
                        label={w.active ? 'ACTIVO' : 'BAJA'}
                        tone={w.active ? 'sage' : 'terracotta'}
                      />
                    </td>
                    <td className="ea-td text-right">
                      <button
                        type="button"
                        onClick={() => openEditWorker(w)}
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
      ) : tab === 'attendance' ? (
        attendance.length === 0 ? (
          <EmptyState
            title="Sin registros de asistencia"
            description="Los pases de lista registrados desde campo o aquí aparecerán en esta matriz editable."
          />
        ) : (
          <div className="ea-card overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className="ea-th">Trabajador</th>
                  <th className="ea-th">Semana</th>
                  {DAYS.map((d) => (
                    <th key={d} className="ea-th text-center">
                      {d}
                    </th>
                  ))}
                  <th className="ea-th text-right">Días</th>
                </tr>
              </thead>
              <tbody>
                {attendance.map((rec) => (
                  <tr key={rec.id}>
                    <td className="ea-td">
                      <div className="font-semibold">{rec.workerName}</div>
                      <div className="text-[11px] text-[#7A7A7A]">{rec.projectName}</div>
                    </td>
                    <td className="ea-td font-mono">{rec.weekStart}</td>
                    {DAYS.map((d, idx) => {
                      const entry = rec.weeklyDays?.[idx];
                      const status = entry?.status || 'DIA_TRABAJADO';
                      return (
                        <td key={d} className="ea-td text-center">
                          <select
                            className="bg-transparent border border-[#DCDCDC] dark:border-[#343434] px-1 py-1 text-[10px] font-mono"
                            value={status}
                            onChange={(e) =>
                              void handleToggleDay(rec, idx, e.target.value as AttendanceDayStatus)
                            }
                          >
                            <option value="DIA_TRABAJADO">A</option>
                            <option value="MEDIO_DIA">½</option>
                            <option value="RETARDO">R</option>
                            <option value="FALTA">F</option>
                            <option value="PERMISO">P</option>
                            <option value="INCAPACIDAD">I</option>
                          </select>
                        </td>
                      );
                    })}
                    <td className="ea-td text-right font-mono tabular-nums font-semibold">
                      {rec.daysWorked}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : (
        payroll.length === 0 ? (
          <EmptyState
            title="Sin nóminas generadas"
            description="Genera la nómina semanal a partir del personal activo para editar bonos, préstamos y descuentos."
            action={
              <button type="button" onClick={handleGenerateWeekPayroll} className="ea-btn-accent">
                Generar nómina semanal
              </button>
            }
          />
        ) : (
          <div className="ea-card overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className="ea-th">Trabajador / Semana</th>
                  <th className="ea-th text-right">Base</th>
                  <th className="ea-th text-right">Extras/Bonos</th>
                  <th className="ea-th text-right">Préstamo desc.</th>
                  <th className="ea-th text-right">Otros descuentos</th>
                  <th className="ea-th text-right">Neto a pagar</th>
                  <th className="ea-th">Estatus</th>
                  <th className="ea-th text-right">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {payroll.map((p) => (
                  <tr key={p.id} className="hover:bg-[#F7F7F7] dark:hover:bg-[#242424]">
                    <td className="ea-td">
                      <div className="font-semibold flex items-center gap-1.5">
                        <span>{p.workerName}</span>
                        {(p.attachments?.length || 0) > 0 && (
                          <span className="inline-flex items-center gap-0.5 font-mono text-[10px] text-[#666666] dark:text-[#A3A3A3]">
                            <Paperclip className="w-3 h-3" />
                            {p.attachments?.length}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-[#7A7A7A]">
                        {p.weekStart} · {p.projectName}
                      </div>
                      {tab === 'discounts' && p.discountNotes && (
                        <div className="text-[11px] text-[#8F3F3A] dark:text-[#DA8C86] mt-0.5">
                          Nota: {p.discountNotes}
                        </div>
                      )}
                    </td>
                    <td className="ea-td text-right font-mono tabular-nums">
                      {formatMxn(p.baseSalaryMxn)}
                    </td>
                    <td className="ea-td text-right font-mono tabular-nums">
                      {formatMxn(Number(p.overtimePayMxn || 0) + Number(p.adjustmentsMxn || 0))}
                    </td>
                    <td className="ea-td text-right font-mono tabular-nums text-[#8F3F3A] dark:text-[#DA8C86]">
                      -{formatMxn(p.loansDeductionMxn)}
                    </td>
                    <td className="ea-td text-right font-mono tabular-nums text-[#8F3F3A] dark:text-[#DA8C86]">
                      -{formatMxn(p.otherDeductionsMxn)}
                    </td>
                    <td className="ea-td text-right font-mono tabular-nums font-semibold">
                      {formatMxn(p.totalToPayMxn)}
                    </td>
                    <td className="ea-td">
                      <StatusText label={p.status} tone={statusToneFor(p.status)} />
                    </td>
                    <td className="ea-td text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openPayrollEdit(p)}
                        className="ea-btn-secondary !px-2.5 !py-1.5 mr-1"
                      >
                        {tab === 'discounts' ? 'Descuento' : 'Editar'}
                      </button>
                      {p.status === 'Por autorizar' && (
                        <button
                          type="button"
                          onClick={() => handlePayrollStatus(p, 'Autorizada')}
                          className="ea-btn-accent !px-2.5 !py-1.5 mr-1"
                        >
                          Autorizar
                        </button>
                      )}
                      {p.status === 'Autorizada' && (
                        <button
                          type="button"
                          onClick={() => handlePayrollStatus(p, 'Pagada')}
                          className="ea-btn-sage !px-2.5 !py-1.5"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Pagar</span>
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      {/* Modal Trabajador */}
      <Modal
        open={workerModal}
        title={editingWorker ? 'Editar expediente' : 'Alta de trabajador'}
        subtitle="Al guardar un cambio se sincronizan en batch su asistencia y nóminas no pagadas."
        onClose={() => setWorkerModal(false)}
        maxWidth="max-w-3xl"
      >
        <form onSubmit={handleSaveWorker} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="ea-label">Nombre completo</label>
              <input
                className="ea-input"
                value={wForm.fullName}
                onChange={(e) => setWForm({ ...wForm, fullName: e.target.value })}
                required
              />
            </div>
            <div>
              <label className="ea-label">Teléfono</label>
              <input
                className="ea-input font-mono"
                value={wForm.phone}
                onChange={(e) => setWForm({ ...wForm, phone: e.target.value })}
              />
            </div>
            <div>
              <label className="ea-label">Puesto</label>
              <input
                className="ea-input"
                value={wForm.position}
                onChange={(e) => setWForm({ ...wForm, position: e.target.value })}
                required
              />
            </div>
            <div>
              <label className="ea-label">Especialidad</label>
              <input
                className="ea-input"
                value={wForm.specialty}
                onChange={(e) => setWForm({ ...wForm, specialty: e.target.value })}
              />
            </div>
            <div>
              <label className="ea-label">Obra asignada</label>
              <input
                className="ea-input"
                value={wForm.assignedProject}
                onChange={(e) => setWForm({ ...wForm, assignedProject: e.target.value })}
              />
            </div>
            <div>
              <label className="ea-label">Salario semanal MXN</label>
              <input
                type="number"
                step="0.01"
                className="ea-input font-mono"
                value={wForm.weeklySalaryMxn}
                onChange={(e) => setWForm({ ...wForm, weeklySalaryMxn: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="ea-label">Tipo de pago</label>
              <select
                className="ea-input"
                value={wForm.payType}
                onChange={(e) => setWForm({ ...wForm, payType: e.target.value as PayType })}
              >
                <option value="Semanal">Semanal</option>
                <option value="Quincenal">Quincenal</option>
                <option value="Por día">Por día</option>
              </select>
            </div>
            <div className="flex items-end pb-2">
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  className="accent-[#4E7A66]"
                  checked={wForm.active}
                  onChange={(e) => setWForm({ ...wForm, active: e.target.checked })}
                />
                <span>Trabajador activo</span>
              </label>
            </div>
          </div>

          <div className="border-t border-[#EAEAEA] dark:border-[#2A2A2A] pt-3">
            <p className="font-mono text-[11px] text-[#666666] dark:text-[#A3A3A3] mb-2">Seguro Social / Médico (IMSS)</p>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label className="ea-label">Estatus IMSS</label>
                <select
                  className="ea-input"
                  value={wForm.imssStatus}
                  onChange={(e) => setWForm({ ...wForm, imssStatus: e.target.value as ImssStatus })}
                >
                  <option value="Vigente">Vigente</option>
                  <option value="En trámite">En trámite</option>
                  <option value="Baja">Baja</option>
                  <option value="Sin registrar">Sin registrar</option>
                </select>
              </div>
              <div>
                <label className="ea-label">NSS</label>
                <input
                  className="ea-input font-mono"
                  value={wForm.nss}
                  onChange={(e) => setWForm({ ...wForm, nss: e.target.value })}
                />
              </div>
              <div>
                <label className="ea-label">Tipo de sangre</label>
                <input
                  className="ea-input font-mono"
                  placeholder="O+"
                  value={wForm.bloodType}
                  onChange={(e) => setWForm({ ...wForm, bloodType: e.target.value })}
                />
              </div>
              <div>
                <label className="ea-label">CURP</label>
                <input
                  className="ea-input font-mono uppercase"
                  value={wForm.curp}
                  onChange={(e) => setWForm({ ...wForm, curp: e.target.value })}
                />
              </div>
            </div>
          </div>

          <div className="border-t border-[#EAEAEA] dark:border-[#2A2A2A] pt-3">
            <p className="font-mono text-[11px] text-[#666666] dark:text-[#A3A3A3] mb-2">Contacto de Emergencia</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="ea-label">Nombre</label>
                <input
                  className="ea-input"
                  value={wForm.emergencyContactName}
                  onChange={(e) => setWForm({ ...wForm, emergencyContactName: e.target.value })}
                />
              </div>
              <div>
                <label className="ea-label">Teléfono</label>
                <input
                  className="ea-input font-mono"
                  value={wForm.emergencyContactPhone}
                  onChange={(e) => setWForm({ ...wForm, emergencyContactPhone: e.target.value })}
                />
              </div>
              <div>
                <label className="ea-label">Parentesco</label>
                <input
                  className="ea-input"
                  value={wForm.emergencyContactRelation}
                  onChange={(e) =>
                    setWForm({ ...wForm, emergencyContactRelation: e.target.value })
                  }
                />
              </div>
            </div>
          </div>

          <AttachmentsPanel
            label="Expediente digital (alta IMSS, INE, contrato, PDF, fotos)"
            folderPath={buildEntityFolderPath(
              '05_Personal_y_Nomina/Altas_IMSS_Expedientes',
              wForm.fullName || 'Trabajador',
            )}
            uploadedByEmail={email}
            attachments={workerAttachments}
            onChange={setWorkerAttachments}
            deferUpload={!editingWorker}
            pendingFiles={workerPendingFiles}
            onPendingFilesChange={setWorkerPendingFiles}
          />

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setWorkerModal(false)} className="ea-btn-secondary">
              Cancelar
            </button>
            <button type="submit" className="ea-btn-primary">
              Guardar expediente
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Nómina / Préstamos / Descuentos */}
      <Modal
        open={Boolean(payModal)}
        title={`Nómina y descuentos · ${payModal?.workerName || ''}`}
        subtitle={`Base: ${formatMxn(payModal?.baseSalaryMxn)} · Neto recalculado: ${formatMxn(
          calcPayrollTotal({
            baseSalaryMxn: payModal?.baseSalaryMxn || 0,
            overtimePayMxn: pForm.overtimePayMxn,
            adjustmentsMxn: pForm.adjustmentsMxn,
            lateDeductionMxn: pForm.lateDeductionMxn,
            loansDeductionMxn: pForm.loansDeductionMxn,
            otherDeductionsMxn: pForm.otherDeductionsMxn,
          }),
        )}`}
        onClose={() => setPayModal(null)}
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleSavePayroll} className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div>
              <label className="ea-label">Horas extra</label>
              <input
                type="number"
                step="0.5"
                className="ea-input font-mono"
                value={pForm.overtimeHours}
                onChange={(e) => setPForm({ ...pForm, overtimeHours: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="ea-label">Pago horas extra</label>
              <input
                type="number"
                step="0.01"
                className="ea-input font-mono"
                value={pForm.overtimePayMxn}
                onChange={(e) => setPForm({ ...pForm, overtimePayMxn: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="ea-label">Ajustes / Bonos</label>
              <input
                type="number"
                step="0.01"
                className="ea-input font-mono"
                value={pForm.adjustmentsMxn}
                onChange={(e) => setPForm({ ...pForm, adjustmentsMxn: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="ea-label">Descuento retardos</label>
              <input
                type="number"
                step="0.01"
                className="ea-input font-mono"
                value={pForm.lateDeductionMxn}
                onChange={(e) => setPForm({ ...pForm, lateDeductionMxn: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="ea-label">Nuevo préstamo semana</label>
              <input
                type="number"
                step="0.01"
                className="ea-input font-mono"
                value={pForm.newLoanThisWeekMxn}
                onChange={(e) => setPForm({ ...pForm, newLoanThisWeekMxn: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="ea-label">Abono préstamo</label>
              <input
                type="number"
                step="0.01"
                className="ea-input font-mono"
                value={pForm.loansDeductionMxn}
                onChange={(e) => setPForm({ ...pForm, loansDeductionMxn: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="ea-label">Otros descuentos MXN</label>
              <input
                type="number"
                min={0}
                max={1_000_000}
                step="0.01"
                className="ea-input font-mono"
                value={pForm.otherDeductionsMxn}
                onChange={(e) => setPForm({ ...pForm, otherDeductionsMxn: Number(e.target.value) })}
              />
            </div>
            <div className="col-span-2">
              <label className="ea-label">Notas de descuento (máx. 500 caracteres)</label>
              <input
                className="ea-input"
                maxLength={500}
                value={pForm.discountNotes}
                onChange={(e) => setPForm({ ...pForm, discountNotes: e.target.value })}
                placeholder="Motivo del descuento…"
              />
            </div>
          </div>
          <div className="space-y-2 border-t border-[#EAEAEA] dark:border-[#2A2A2A] pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="ea-label !mb-0">Carpeta destino en Dropbox</label>
              <select
                className="ea-input sm:w-64"
                value={payFolderType}
                onChange={(e) =>
                  setPayFolderType(
                    e.target.value as 'Nominas_y_Descuentos' | 'Prestamos_Transferencias',
                  )
                }
              >
                <option value="Nominas_y_Descuentos">Nóminas y Descuentos</option>
                <option value="Prestamos_Transferencias">Préstamos y Transferencias</option>
              </select>
            </div>
            <AttachmentsPanel
              compact
              label="Comprobantes de nómina / préstamo / transferencia"
              folderPath={`${DROPBOX_ROOT}/05_Personal_y_Nomina/${payFolderType}/${buildSafeMonthFolder()}`}
              uploadedByEmail={email}
              attachments={payAttachments}
              onChange={setPayAttachments}
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setPayModal(null)} className="ea-btn-secondary">
              Cancelar
            </button>
            <button type="submit" className="ea-btn-primary">
              Guardar y recalcular
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
