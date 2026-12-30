import { useEffect, useState, type ReactNode } from 'react';
import {
  LayoutDashboard,
  SlidersHorizontal,
  Building2,
  ClipboardList,
  ShoppingBag,
  ReceiptText,
  Users,
  Wrench,
  TrendingUp,
  CheckSquare,
  Contact,
  FolderOpen,
  ScrollText,
  FileBarChart2,
  Cloud,
  Menu,
  X,
  Moon,
  Sun,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import type { NavSectionId } from '@/src/types/ea';
import { useAuth } from '@/src/context/AuthContext';
import { useTheme } from '@/src/context/ThemeContext';
import { subscribeQuota, type QuotaStats } from '@/src/services/quotaTracker';
import { isDropboxConnected, subscribeDropboxStatus } from '@/src/services/dropbox';
import { maybeRunAutoBackup } from '@/src/services/dropboxBackup';
import { BrandLockup } from '@/src/components/ui/BrandMark';

interface NavGroup {
  label: string;
  items: { id: NavSectionId; label: string; icon: typeof LayoutDashboard }[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Dirección',
    items: [
      { id: 'dashboard', label: 'Inicio', icon: LayoutDashboard },
      { id: 'config', label: 'Empresa y Roles', icon: SlidersHorizontal },
    ],
  },
  {
    label: 'Operación',
    items: [
      { id: 'projects', label: 'Obras', icon: Building2 },
      { id: 'requisitions', label: 'Requisiciones', icon: ClipboardList },
      { id: 'purchases', label: 'Compras', icon: ShoppingBag },
      { id: 'payables', label: 'Cuentas por Pagar', icon: ReceiptText },
      { id: 'progress', label: 'Avances de Obra', icon: TrendingUp },
    ],
  },
  {
    label: 'Equipo y Activos',
    items: [
      { id: 'personnel', label: 'Personal y Nómina', icon: Users },
      { id: 'inventory', label: 'Inventario', icon: Wrench },
      { id: 'tasks', label: 'Pendientes y Avisos', icon: CheckSquare },
      { id: 'directory', label: 'Clientes y Prov.', icon: Contact },
      { id: 'documents', label: 'Documentos', icon: FolderOpen },
    ],
  },
  {
    label: 'Control',
    items: [
      { id: 'audit', label: 'Auditoría', icon: ScrollText },
      { id: 'reports', label: 'Reportes', icon: FileBarChart2 },
      { id: 'dropbox', label: 'Dropbox', icon: Cloud },
    ],
  },
];

const SECTION_LABELS: Record<NavSectionId, string> = NAV_GROUPS.flatMap((g) => g.items).reduce(
  (acc, item) => {
    acc[item.id] = item.label;
    return acc;
  },
  {} as Record<NavSectionId, string>,
);

export function AppShell({
  active,
  onNavigate,
  children,
}: {
  active: NavSectionId;
  onNavigate: (section: NavSectionId) => void;
  children: ReactNode;
}) {
  const { userDoc, roleDoc, email, isRootAdmin, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [quota, setQuota] = useState<QuotaStats>({ reads: 0, writes: 0, lastUpdated: Date.now() });
  const [dropboxConnected, setDropboxConnected] = useState<boolean>(() => isDropboxConnected());

  useEffect(() => {
    return subscribeQuota(setQuota);
  }, []);

  useEffect(() => {
    return subscribeDropboxStatus(setDropboxConnected);
  }, []);

  useEffect(() => {
    const canAdmin = Boolean(isRootAdmin || roleDoc?.canAdmin);
    if (!dropboxConnected || !canAdmin || !email) return;
    void maybeRunAutoBackup({
      email,
      actorName: userDoc?.fullName,
      canAdmin,
    });
  }, [dropboxConnected, email, isRootAdmin, roleDoc?.canAdmin, userDoc?.fullName]);

  const handleSelect = (id: NavSectionId) => {
    onNavigate(id);
    setMobileOpen(false);
  };

  const renderSidebarContent = (isCompact: boolean) => (
    <div className="flex flex-col h-full">
      <div className="h-16 px-4 flex items-center justify-between border-b border-[#DCDCDC] dark:border-[#2E2E2E] shrink-0">
        <BrandLockup compact={isCompact} showTagline />
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-1 text-[#666666] dark:text-[#A3A3A3] cursor-pointer"
          aria-label="Cerrar menú"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto py-4 px-2.5 space-y-5">
        {NAV_GROUPS.map((group) => (
          <div key={group.label}>
            {!isCompact && (
              <p className="px-2.5 mb-1.5 text-[10px] font-semibold tracking-[0.14em] uppercase text-[#8A8A8A] dark:text-[#707070]">
                {group.label}
              </p>
            )}
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const isActive = active === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelect(item.id)}
                    title={isCompact ? item.label : undefined}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 text-xs transition-colors cursor-pointer ${
                      isCompact ? 'justify-center' : ''
                    } ${
                      isActive
                        ? 'bg-[#1A1A1A] dark:bg-[#F2F2F2] text-[#FFFFFF] dark:text-[#1A1A1A] font-semibold'
                        : 'text-[#5A5A5A] dark:text-[#A3A3A3] hover:bg-[#F2F2F2] dark:hover:bg-[#242424] hover:text-[#1A1A1A] dark:hover:text-[#FFFFFF]'
                    }`}
                  >
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        isActive ? 'opacity-100' : 'opacity-75'
                      }`}
                    />
                    {!isCompact && <span className="truncate">{item.label}</span>}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Pie discreto de cuota local Spark */}
      <div className="border-t border-[#DCDCDC] dark:border-[#2E2E2E] p-3 shrink-0 space-y-2.5">
        {!isCompact ? (
          <div className="flex items-center justify-between text-[11px] font-mono text-[#666666] dark:text-[#A3A3A3]">
            <span>Sesión Spark</span>
            <span className="tabular-nums">
              L:{quota.reads} · E:{quota.writes}
            </span>
          </div>
        ) : (
          <div
            className="text-[10px] font-mono text-center text-[#666666] dark:text-[#A3A3A3]"
            title={`Lecturas: ${quota.reads} / Escrituras: ${quota.writes}`}
          >
            {quota.reads}
          </div>
        )}
        {!isCompact && (
          <div className="flex items-center justify-between gap-2 pt-1">
            <div className="min-w-0">
              <div className="text-[11px] font-semibold truncate text-[#1A1A1A] dark:text-[#F2F2F2]">
                {userDoc?.fullName || email}
              </div>
              <div className="text-[10px] text-[#7A7A7A] dark:text-[#8A8A8A] truncate">
                {roleDoc?.shortTitle || userDoc?.roleId}
              </div>
            </div>
            <button
              type="button"
              onClick={logout}
              title="Cerrar sesión"
              className="p-1.5 text-[#666666] dark:text-[#A3A3A3] hover:text-[#A8544E] cursor-pointer"
              aria-label="Cerrar sesión"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F2F2F2] dark:bg-[#141414] text-[#1A1A1A] dark:text-[#F2F2F2]">
      {/* Barra lateral escritorio */}
      <aside
        className={`hidden lg:flex flex-col shrink-0 bg-white dark:bg-[#1C1C1C] border-r border-[#DCDCDC] dark:border-[#2E2E2E] sticky top-0 h-screen transition-all no-print ${
          collapsed ? 'w-16' : 'w-64'
        }`}
      >
        {renderSidebarContent(collapsed)}
      </aside>

      {/* Drawer móvil */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div
            className="fixed inset-0 bg-black/50"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-64 max-w-[82vw] bg-white dark:bg-[#1C1C1C] border-r border-[#DCDCDC] dark:border-[#2E2E2E] h-full">
            {renderSidebarContent(false)}
          </aside>
        </div>
      )}

      {/* Contenido principal */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 px-4 sm:px-6 flex items-center justify-between gap-4 border-b border-[#D6D6D6] dark:border-[#2B2B2B] bg-white/95 dark:bg-[#1A1A1A]/95 backdrop-blur-xs sticky top-0 z-30 no-print overflow-visible">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 text-[#666666] dark:text-[#C8C8C8] cursor-pointer shrink-0"
              aria-label="Abrir navegación"
            >
              <Menu className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              className="hidden lg:inline-flex p-2 text-[#666666] dark:text-[#C8C8C8] hover:text-[#0F0F0F] dark:hover:text-[#FFFFFF] cursor-pointer shrink-0"
              aria-label="Contraer o expandir barra lateral"
            >
              {collapsed ? (
                <PanelLeftOpen className="w-4 h-4" />
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )}
            </button>
            <div className="flex items-center gap-2 text-xs min-w-0">
              <span className="text-[#666666] dark:text-[#9A9A9A] hidden sm:inline whitespace-nowrap lowercase font-display">
                espacio arquitectura
              </span>
              <span className="text-[#C8C8C8] dark:text-[#404040] hidden sm:inline">/</span>
              <span className="font-semibold text-[#0F0F0F] dark:text-[#FFFFFF] truncate">
                {SECTION_LABELS[active]}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 pr-1 shrink-0 overflow-visible">
            <button
              type="button"
              onClick={() => handleSelect('dropbox')}
              className="hidden sm:inline-flex items-center gap-2 text-xs text-[#666666] dark:text-[#C8C8C8] hover:text-[#0F0F0F] dark:hover:text-[#FFFFFF] px-2.5 py-2 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Cloud className="w-4 h-4 text-[#9A9A9A] shrink-0" />
              <span>{dropboxConnected ? 'Dropbox activo' : 'Conectar Dropbox'}</span>
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              className="inline-flex items-center justify-center w-9 h-9 text-[#666666] dark:text-[#C8C8C8] hover:text-[#0F0F0F] dark:hover:text-[#FFFFFF] hover:bg-[#F3F3F3] dark:hover:bg-[#2B2B2B] transition-colors cursor-pointer shrink-0"
              aria-label="Alternar tema claro y oscuro"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
