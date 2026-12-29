import { useCallback, useEffect, useState } from 'react';
import {
  collection,
  getDocs,
  limit,
  query,
  where,
} from 'firebase/firestore';
import {
  ArrowUpRight,
  Building2,
  ClipboardList,
  UserCheck,
  Bell,
  Cloud,
} from 'lucide-react';
import { useAuth } from '@/src/context/AuthContext';
import { getDb } from '@/src/services/firebase';
import { getCached, setCached } from '@/src/services/firestoreCache';
import { trackRead } from '@/src/services/quotaTracker';
import { extractFirestoreError, formatMxn } from '@/src/services/firestoreHelpers';
import { ModuleHeader, ErrorBanner } from '@/src/components/ui/Primitives';
import type {
  DashboardSnapshot,
  NavSectionId,
  ProjectDoc,
} from '@/src/types/ea';

const CACHE_KEY = 'dashboard:summary';

export function DashboardModule({
  onNavigate,
}: {
  onNavigate: (section: NavSectionId) => void;
}) {
  const { email, companyConfig, userDoc } = useAuth();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastLoadedAt, setLastLoadedAt] = useState<number | null>(null);

  const [snapshot, setSnapshot] = useState<DashboardSnapshot>({
    activeProjects: 0,
    avgProgress: 0,
    openRequisitions: 0,
    urgentRequisitions: 0,
    monthPurchasesMxn: 0,
    payablesBalanceMxn: 0,
    activeWorkers: 0,
    workersWithImss: 0,
    workersWithoutImss: 0,
    inventoryMaintenance: 0,
    pendingAccessRequests: 0,
  });

  const [recentProjects, setRecentProjects] = useState<ProjectDoc[]>([]);

  const loadSummary = useCallback(
    async (force = false) => {
      if (!email) return;
      if (!force) {
        const hit = getCached<{ snap: DashboardSnapshot; projects: ProjectDoc[] }>(CACHE_KEY);
        if (hit) {
          setSnapshot(hit.data.snap);
          setRecentProjects(hit.data.projects);
          setLastLoadedAt(hit.fetchedAt);
          setLoading(false);
          return;
        }
      }

      setLoading(true);
      setError(null);
      try {
        const db = getDb();
        // Consultas acotadas (limit 50) únicamente con filtros de alcance requeridos por reglas
        const [projS, reqS, purS, payS, wrkS, invS, accS] = await Promise.all([
          getDocs(
            query(
              collection(db, 'projects'),
              where('visibleToEmails', 'array-contains', email),
              limit(50),
            ),
          ),
          getDocs(
            query(
              collection(db, 'requisitions'),
              where('visibleToEmails', 'array-contains', email),
              limit(50),
            ),
          ),
          getDocs(
            query(
              collection(db, 'purchases'),
              where('visibleToEmails', 'array-contains', email),
              limit(50),
            ),
          ),
          getDocs(
            query(
              collection(db, 'accounts_payable'),
              where('visibleToEmails', 'array-contains', email),
              limit(50),
            ),
          ),
          getDocs(
            query(
              collection(db, 'workers'),
              where('visibleToEmails', 'array-contains', email),
              limit(50),
            ),
          ),
          getDocs(
            query(
              collection(db, 'inventory_items'),
              where('visibleToEmails', 'array-contains', email),
              limit(50),
            ),
          ),
          getDocs(
            query(
              collection(db, 'access_requests'),
              where('adminAccessEmails', 'array-contains', email),
              limit(30),
            ),
          ).catch(() => null),
        ]);

        trackRead(
          projS.size +
            reqS.size +
            purS.size +
            payS.size +
            wrkS.size +
            invS.size +
            (accS?.size || 0),
        );

        const projects = projS.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ProjectDoc, 'id'>) }));
        const activeProj = projects.filter((p) => p.status !== 'CERRADO');
        const avgProgress = activeProj.length
          ? Math.round(
              activeProj.reduce((sum, p) => sum + Number(p.realProgress || 0), 0) /
                activeProj.length,
            )
          : 0;

        const openStatuses = new Set(['BORRADOR', 'PENDIENTE', 'ASIGNADA', 'EN_PROCESO', 'SUMINISTRO_PARCIAL']);
        let openRequisitions = 0;
        let urgentRequisitions = 0;
        reqS.docs.forEach((d) => {
          const data = d.data();
          if (openStatuses.has(String(data.status || ''))) {
            openRequisitions++;
            if (['URGENTE', 'ALTA'].includes(String(data.priority || '').toUpperCase())) {
              urgentRequisitions++;
            }
          }
        });

        const monthPrefix = new Date().toISOString().slice(0, 7);
        let monthPurchasesMxn = 0;
        purS.docs.forEach((d) => {
          const data = d.data();
          if (data.status !== 'CANCELADA' && String(data.purchaseDate || '').startsWith(monthPrefix)) {
            monthPurchasesMxn += Number(data.amountMxn || 0);
          }
        });

        let payablesBalanceMxn = 0;
        payS.docs.forEach((d) => {
          const data = d.data();
          if (!['LIQUIDADO', 'CANCELADA'].includes(String(data.status || ''))) {
            payablesBalanceMxn += Math.max(
              0,
              Number(data.totalAmountMxn || 0) - Number(data.paidAmountMxn || 0),
            );
          }
        });

        let activeWorkers = 0;
        let workersWithImss = 0;
        let workersWithoutImss = 0;
        wrkS.docs.forEach((d) => {
          const data = d.data();
          if (data.active !== false) {
            activeWorkers++;
            if (data.imssStatus === 'Vigente') workersWithImss++;
            else workersWithoutImss++;
          }
        });

        const inventoryMaintenance = invS.docs.filter(
          (d) => d.data().status === 'Mantenimiento',
        ).length;

        const pendingAccessRequests = accS
          ? accS.docs.filter((d) => d.data().status === 'PENDIENTE').length
          : 0;

        const computed: DashboardSnapshot = {
          activeProjects: activeProj.length,
          avgProgress,
          openRequisitions,
          urgentRequisitions,
          monthPurchasesMxn,
          payablesBalanceMxn,
          activeWorkers,
          workersWithImss,
          workersWithoutImss,
          inventoryMaintenance,
          pendingAccessRequests,
        };

        setSnapshot(computed);
        setRecentProjects(activeProj.slice(0, 5));
        setCached(CACHE_KEY, { snap: computed, projects: activeProj.slice(0, 5) });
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
    void loadSummary(false);
  }, [loadSummary]);

  const kpis = [
    {
      label: 'Obras activas',
      value: String(snapshot.activeProjects),
      sub: `Avance promedio ${snapshot.avgProgress}%`,
      target: 'projects' as NavSectionId,
    },
    {
      label: 'Requisiciones abiertas',
      value: String(snapshot.openRequisitions),
      sub: `${snapshot.urgentRequisitions} urgentes o altas`,
      target: 'requisitions' as NavSectionId,
      alert: snapshot.urgentRequisitions > 0,
    },
    {
      label: 'Compras del mes',
      value: formatMxn(snapshot.monthPurchasesMxn),
      sub: 'Acumulado en periodo actual',
      target: 'purchases' as NavSectionId,
    },
    {
      label: 'Saldo Cuentas por Pagar',
      value: formatMxn(snapshot.payablesBalanceMxn),
      sub: 'Compromisos pendientes',
      target: 'payables' as NavSectionId,
    },
    {
      label: 'Personal activo',
      value: String(snapshot.activeWorkers),
      sub: `${snapshot.workersWithImss} con IMSS · ${snapshot.workersWithoutImss} sin registro`,
      target: 'personnel' as NavSectionId,
    },
    {
      label: 'Inventario en mantenimiento',
      value: String(snapshot.inventoryMaintenance),
      sub: 'Equipos y herramientas fuera de obra',
      target: 'inventory' as NavSectionId,
      alert: snapshot.inventoryMaintenance > 0,
    },
    {
      label: 'Solicitudes de acceso',
      value: String(snapshot.pendingAccessRequests),
      sub: 'Pendientes de revisión administrativa',
      target: 'config' as NavSectionId,
      alert: snapshot.pendingAccessRequests > 0,
    },
    {
      label: 'Fase operativa App',
      value: `Fase ${companyConfig.activePhase}`,
      sub: companyConfig.offlineSyncEnabled ? 'Caché offline activa' : 'Caché offline desactivada',
      target: 'config' as NavSectionId,
    },
  ];

  return (
    <div className="space-y-6">
      <ModuleHeader
        title={companyConfig.dashboardHeadline || `Bienvenido, ${(userDoc?.fullName || email).split(' ')[0]}`}
        description={
          companyConfig.dashboardSubtitle ||
          `${companyConfig.companyName} · ${companyConfig.tagline}. Los datos se consultan bajo demanda para preservar la cuota gratuita de Firebase Spark.`
        }
        lastLoadedAt={lastLoadedAt}
        onRefresh={() => loadSummary(true)}
        refreshing={loading}
      />

      {error && <ErrorBanner message={error} onRetry={() => loadSummary(true)} />}

      {/* Grid de KPIs con bordes sutiles sin tarjetas anidadas */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-px bg-[#DCDCDC] dark:bg-[#2E2E2E] border border-[#DCDCDC] dark:border-[#2E2E2E]">
        {kpis.map((kpi) => (
          <button
            key={kpi.label}
            type="button"
            onClick={() => onNavigate(kpi.target)}
            className="group bg-white dark:bg-[#1C1C1C] p-5 text-left hover:bg-[#F7F7F7] dark:hover:bg-[#222222] transition-colors cursor-pointer"
          >
            <div className="flex items-start justify-between gap-2">
              <span className="text-[11px] font-medium text-[#666666] dark:text-[#A3A3A3]">
                {kpi.label}
              </span>
              <ArrowUpRight className="w-3.5 h-3.5 text-[#8A8A8A] group-hover:text-[#1A1A1A] dark:group-hover:text-[#FFFFFF] transition-colors shrink-0" />
            </div>
            <div
              className={`mt-2.5 font-mono text-2xl font-medium tabular-nums ${
                kpi.alert
                  ? 'text-[#8F3F3A] dark:text-[#DA8C86]'
                  : 'text-[#1A1A1A] dark:text-[#F2F2F2]'
              }`}
            >
              {loading ? '—' : kpi.value}
            </div>
            <p className="mt-1.5 text-[11px] text-[#7A7A7A] dark:text-[#8A8A8A]">
              {kpi.sub}
            </p>
          </button>
        ))}
      </div>

      {/* Dos columnas: Obras activas + Accesos rápidos */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-8 ea-card">
          <div className="flex items-center justify-between px-5 py-4 border-b border-[#EAEAEA] dark:border-[#2A2A2A]">
            <h2 className="font-display text-2xl font-semibold">Obras en ejecución</h2>
            <button
              type="button"
              onClick={() => onNavigate('projects')}
              className="text-xs text-[#1A1A1A] dark:text-[#E5E5E5] hover:underline cursor-pointer"
            >
              Ver todas
            </button>
          </div>
          {recentProjects.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#666666] dark:text-[#A3A3A3]">
              {loading
                ? 'Consultando obras activas…'
                : 'No hay obras registradas en tu alcance actual.'}
            </div>
          ) : (
            <div className="divide-y divide-[#EAEAEA] dark:divide-[#262626]">
              {recentProjects.map((proj) => (
                <div
                  key={proj.id}
                  onClick={() => onNavigate('projects')}
                  className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#F7F7F7] dark:hover:bg-[#242424] cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-mono text-[#1A1A1A] dark:text-[#E5E5E5]">
                        {proj.code}
                      </span>
                      <span className="font-semibold text-[#1A1A1A] dark:text-[#F2F2F2] truncate">
                        {proj.name}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#7A7A7A] dark:text-[#8A8A8A] mt-0.5 truncate">
                      {proj.client} · {proj.location} · {proj.sector}
                    </p>
                  </div>
                  <div className="flex items-center gap-4 shrink-0 sm:w-52">
                    <div className="flex-1 h-1.5 bg-[#EAEAEA] dark:bg-[#2E2E2E] overflow-hidden">
                      <div
                        className="h-full bg-[#1A1A1A] dark:bg-[#F2F2F2]"
                        style={{ width: `${Math.min(100, Math.max(0, Number(proj.realProgress || 0)))}%` }}
                      />
                    </div>
                    <span className="font-mono text-xs tabular-nums w-10 text-right">
                      {Number(proj.realProgress || 0)}%
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="lg:col-span-4 ea-card">
          <div className="px-5 py-4 border-b border-[#EAEAEA] dark:border-[#2A2A2A]">
            <h2 className="font-display text-2xl font-semibold">Accesos rápidos</h2>
          </div>
          <div className="p-3 space-y-1.5">
            <button
              type="button"
              onClick={() => onNavigate('config')}
              className="w-full flex items-center gap-3 px-3 py-2.5 text-left text-xs hover:bg-[#F7F7F7] dark:hover:bg-[#242424] border border-transparent hover:border-[#DCDCDC] dark:hover:border-[#2E2E2E] transition-colors cursor-pointer"
            >
              <UserCheck className="w-4 h-4 text-[#666666] dark:text-[#A3A3A3] shrink-0" />
              <div>
                <div className="font-semibold">Aprobar usuarios y roles</div>
                <div className="text-[11px] text-[#7A7A7A] dark:text-[#8A8A8A]">
                  Permisos remotos sin recompilar Android
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('projects')}
              className="w-full flex items-center gap-3 px-3 py-2.5 text-left text-xs hover:bg-[#F7F7F7] dark:hover:bg-[#242424] border border-transparent hover:border-[#DCDCDC] dark:hover:border-[#2E2E2E] transition-colors cursor-pointer"
            >
              <Building2 className="w-4 h-4 text-[#666666] dark:text-[#A3A3A3] shrink-0" />
              <div>
                <div className="font-semibold">Crear o editar obra</div>
                <div className="text-[11px] text-[#7A7A7A] dark:text-[#8A8A8A]">
                  Presupuesto, portada y galería Dropbox
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('requisitions')}
              className="w-full flex items-center gap-3 px-3 py-2.5 text-left text-xs hover:bg-[#F7F7F7] dark:hover:bg-[#242424] border border-transparent hover:border-[#DCDCDC] dark:hover:border-[#2E2E2E] transition-colors cursor-pointer"
            >
              <ClipboardList className="w-4 h-4 text-[#666666] dark:text-[#A3A3A3] shrink-0" />
              <div>
                <div className="font-semibold">Nueva requisición mixta</div>
                <div className="text-[11px] text-[#7A7A7A] dark:text-[#8A8A8A]">
                  Folio atómico REQ-XXXX multi-categoría
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('tasks')}
              className="w-full flex items-center gap-3 px-3 py-2.5 text-left text-xs hover:bg-[#F7F7F7] dark:hover:bg-[#242424] border border-transparent hover:border-[#DCDCDC] dark:hover:border-[#2E2E2E] transition-colors cursor-pointer"
            >
              <Bell className="w-4 h-4 text-[#666666] dark:text-[#A3A3A3] shrink-0" />
              <div>
                <div className="font-semibold">Enviar aviso a la App</div>
                <div className="text-[11px] text-[#7A7A7A] dark:text-[#8A8A8A]">
                  Alerta segmentada por rol o correo
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('dropbox')}
              className="w-full flex items-center gap-3 px-3 py-2.5 text-left text-xs bg-[#F3F3F3] dark:bg-[#2B2B2B] hover:bg-[#E5E5E5] dark:hover:bg-[#343434] transition-colors cursor-pointer"
            >
              <Cloud className="w-4 h-4 text-[#666666] dark:text-[#C8C8C8] shrink-0" />
              <div>
                <div className="font-semibold">Almacenamiento Dropbox</div>
                <div className="text-[11px] text-[#666666] dark:text-[#9A9A9A]">
                  Conectar carpeta y estructura /Espacio Arquitectura App
                </div>
              </div>
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
