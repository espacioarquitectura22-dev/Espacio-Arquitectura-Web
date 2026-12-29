import { useCallback, useEffect, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
  deleteDoc,
} from 'firebase/firestore';
import {
  Plus,
  Save,
  Trash2,
  Check,
  X as XIcon,
  Edit3,
  Database,
  Shield,
} from 'lucide-react';
import { useAuth } from '@/src/context/AuthContext';
import { useToast } from '@/src/context/ToastContext';
import { getDb } from '@/src/services/firebase';
import { trackRead, trackWrite } from '@/src/services/quotaTracker';
import {
  extractFirestoreError,
  logAuditEvent,
  mergeAdminEmails,
  stripUndefined,
} from '@/src/services/firestoreHelpers';
import {
  EmptyState,
  ErrorBanner,
  Modal,
  ModuleHeader,
  SegmentedTabs,
  StatusText,
  statusToneFor,
} from '@/src/components/ui/Primitives';
import {
  APP_MODULES,
  COMPRAS_DEFAULT_ALLOWED_MODULES,
  ROOT_ADMIN_EMAILS,
  type AccessRequestDoc,
  type AuthorizedUserDoc,
  type RoleDoc,
  type RolePermissions,
} from '@/src/types/ea';

type ConfigTab = 'company' | 'modules' | 'catalogs' | 'roles' | 'requests' | 'users';

const PERMISSION_LABELS: { key: keyof RolePermissions; label: string }[] = [
  { key: 'canRead', label: 'Leer' },
  { key: 'canCreate', label: 'Crear' },
  { key: 'canEdit', label: 'Editar' },
  { key: 'canAuthorize', label: 'Autorizar' },
  { key: 'canCancel', label: 'Cancelar' },
  { key: 'canDownload', label: 'Descargar' },
  { key: 'canAdmin', label: 'Administrar' },
  { key: 'canViewPrivateTasks', label: 'Tareas privadas' },
  { key: 'canViewAmounts', label: 'Ver montos' },
];

function cleanMapEntries(map: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(map)) {
    const trimmed = v.trim();
    if (trimmed) out[k] = trimmed;
  }
  return out;
}

export function ConfigRolesModule() {
  const { email, firebaseUser, companyConfig, setCompanyConfigLocal, userDoc } = useAuth();
  const { toast } = useToast();
  const [tab, setTab] = useState<ConfigTab>('company');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Empresa y control remoto móvil (system_config/company)
  const [companyName, setCompanyName] = useState(companyConfig.companyName);
  const [tagline, setTagline] = useState(companyConfig.tagline);
  const [dashboardHeadline, setDashboardHeadline] = useState(companyConfig.dashboardHeadline || '');
  const [dashboardSubtitle, setDashboardSubtitle] = useState(companyConfig.dashboardSubtitle || '');
  const [hiddenModules, setHiddenModules] = useState<string[]>(companyConfig.hiddenModules || []);
  const [moduleLabels, setModuleLabels] = useState<Record<string, string>>(
    companyConfig.moduleLabels || {},
  );
  const [moduleShortLabels, setModuleShortLabels] = useState<Record<string, string>>(
    companyConfig.moduleShortLabels || {},
  );
  const [customCategories, setCustomCategories] = useState<string[]>(
    companyConfig.customCategories || [],
  );
  const [customDepartments, setCustomDepartments] = useState<string[]>(
    companyConfig.customDepartments || [],
  );
  const [newCategory, setNewCategory] = useState('');
  const [newDepartment, setNewDepartment] = useState('');
  const [offlineSyncEnabled, setOfflineSyncEnabled] = useState(companyConfig.offlineSyncEnabled);
  const [activePhase, setActivePhase] = useState(companyConfig.activePhase);
  const [savingCompany, setSavingCompany] = useState(false);
  const [initializingBase, setInitializingBase] = useState(false);

  // Roles
  const [roles, setRoles] = useState<RoleDoc[]>([]);
  const [roleModalOpen, setRoleModalOpen] = useState(false);
  const [editingRole, setEditingRole] = useState<RoleDoc | null>(null);
  const [roleForm, setRoleForm] = useState<RoleDoc>({
    id: '',
    name: '',
    shortTitle: '',
    description: '',
    level: 4,
    canRead: true,
    canCreate: false,
    canEdit: false,
    canAuthorize: false,
    canCancel: false,
    canDownload: false,
    canAdmin: false,
    canViewPrivateTasks: false,
    canViewAmounts: false,
    allowedModules: [],
    simpleMode: null,
  });

  // Solicitudes (onSnapshot solo mientras la vista está abierta)
  const [requests, setRequests] = useState<AccessRequestDoc[]>([]);

  // Usuarios
  const [users, setUsers] = useState<AuthorizedUserDoc[]>([]);
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [editingUserEmail, setEditingUserEmail] = useState<string | null>(null);
  const [userForm, setUserForm] = useState({
    email: '',
    fullName: '',
    department: '',
    phone: '',
    roleId: 'RESIDENTE_OBRA',
    canViewAmounts: false,
    active: true,
  });

  useEffect(() => {
    setCompanyName(companyConfig.companyName);
    setTagline(companyConfig.tagline);
    setDashboardHeadline(companyConfig.dashboardHeadline || '');
    setDashboardSubtitle(companyConfig.dashboardSubtitle || '');
    setHiddenModules(companyConfig.hiddenModules || []);
    setModuleLabels(companyConfig.moduleLabels || {});
    setModuleShortLabels(companyConfig.moduleShortLabels || {});
    setCustomCategories(companyConfig.customCategories || []);
    setCustomDepartments(companyConfig.customDepartments || []);
    setOfflineSyncEnabled(companyConfig.offlineSyncEnabled);
    setActivePhase(companyConfig.activePhase);
  }, [companyConfig]);

  const loadRoles = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const db = getDb();
      const snap = await getDocs(query(collection(db, 'roles'), limit(40)));
      trackRead(snap.size);
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<RoleDoc, 'id'>) }))
        .sort((a, b) => Number(a.level || 99) - Number(b.level || 99));
      setRoles(list);
    } catch (err) {
      setError(extractFirestoreError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const db = getDb();
      const snap = await getDocs(query(collection(db, 'authorized_users'), limit(50)));
      trackRead(snap.size);
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<AuthorizedUserDoc, 'id'>) }))
        .sort((a, b) => String(a.fullName || a.email).localeCompare(String(b.fullName || b.email)));
      setUsers(list);
    } catch (err) {
      setError(extractFirestoreError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRoles();
    void loadUsers();
  }, [loadRoles, loadUsers]);

  // Listener en tiempo real para access_requests SOLO mientras este módulo está montado
  useEffect(() => {
    if (!email) return;
    const db = getDb();
    const q = query(
      collection(db, 'access_requests'),
      where('adminAccessEmails', 'array-contains', email),
      limit(30),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        trackRead(Math.max(1, snap.docChanges().length));
        const rows = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<AccessRequestDoc, 'id'>),
        }));
        setRequests(rows);
      },
      (err) => {
        setError(extractFirestoreError(err));
      },
    );
    return () => unsub();
  }, [email]);

  const handleSaveCompany = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setSavingCompany(true);
    try {
      const db = getDb();
      const clampedPhase = Math.min(12, Math.max(1, Math.round(Number(activePhase || 1))));
      const cleanedLabels = cleanMapEntries(moduleLabels);
      const cleanedShortLabels = cleanMapEntries(moduleShortLabels);
      const payload = {
        companyName: companyName.trim() || 'espacio arquitectura',
        tagline: tagline.trim() || 'Diseño & Construcción',
        hiddenModules: Array.from(new Set(hiddenModules.map((m) => m.toUpperCase()))),
        moduleLabels: cleanedLabels,
        moduleShortLabels: cleanedShortLabels,
        dashboardHeadline: dashboardHeadline.trim(),
        dashboardSubtitle: dashboardSubtitle.trim(),
        customCategories: Array.from(new Set(customCategories.map((c) => c.trim()).filter(Boolean))),
        customDepartments: Array.from(
          new Set(customDepartments.map((d) => d.trim()).filter(Boolean)),
        ),
        offlineSyncEnabled: Boolean(offlineSyncEnabled),
        activePhase: clampedPhase,
        updatedByUid: firebaseUser?.uid || '',
        updatedAt: serverTimestamp(),
      };

      await setDoc(doc(db, 'system_config', 'company'), stripUndefined(payload), { merge: true });
      trackWrite(1);
      setCompanyConfigLocal({
        companyName: payload.companyName,
        tagline: payload.tagline,
        hiddenModules: payload.hiddenModules,
        moduleLabels: payload.moduleLabels,
        moduleShortLabels: payload.moduleShortLabels,
        dashboardHeadline: payload.dashboardHeadline,
        dashboardSubtitle: payload.dashboardSubtitle,
        customCategories: payload.customCategories,
        customDepartments: payload.customDepartments,
        offlineSyncEnabled: payload.offlineSyncEnabled,
        activePhase: payload.activePhase,
        updatedByUid: firebaseUser?.uid,
      });
      await logAuditEvent({
        module: 'CONFIGURACION',
        action: 'ACTUALIZAR_EMPRESA',
        entityId: 'company',
        summary: `Control remoto actualizado (módulos ocultos: ${payload.hiddenModules.length}, categorías: ${payload.customCategories.length}, depts: ${payload.customDepartments.length})`,
        actorEmail: email,
        actorName: userDoc?.fullName,
      });
      toast('Configuración remota guardada en vivo para la app Android.', 'success');
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    } finally {
      setSavingCompany(false);
    }
  };

  const toggleHiddenModule = (code: string) => {
    setHiddenModules((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code],
    );
  };

  const addCategory = () => {
    const clean = newCategory.trim();
    if (!clean) return;
    if (!customCategories.some((c) => c.toLowerCase() === clean.toLowerCase())) {
      setCustomCategories((prev) => [...prev, clean]);
    }
    setNewCategory('');
  };

  const addDepartment = () => {
    const clean = newDepartment.trim();
    if (!clean) return;
    if (!customDepartments.some((d) => d.toLowerCase() === clean.toLowerCase())) {
      setCustomDepartments((prev) => [...prev, clean]);
    }
    setNewDepartment('');
  };

  const openNewRole = () => {
    setEditingRole(null);
    setRoleForm({
      id: '',
      name: '',
      shortTitle: '',
      description: '',
      level: 4,
      canRead: true,
      canCreate: true,
      canEdit: false,
      canAuthorize: false,
      canCancel: false,
      canDownload: true,
      canAdmin: false,
      canViewPrivateTasks: false,
      canViewAmounts: false,
      allowedModules: [],
      simpleMode: null,
    });
    setRoleModalOpen(true);
  };

  const openEditRole = (r: RoleDoc) => {
    setEditingRole(r);
    setRoleForm({
      ...r,
      allowedModules: Array.isArray(r.allowedModules) ? r.allowedModules : [],
      simpleMode: typeof r.simpleMode === 'boolean' ? r.simpleMode : null,
    });
    setRoleModalOpen(true);
  };

  const toggleRoleAllowedModule = (code: string) => {
    setRoleForm((prev) => {
      const current = prev.allowedModules || [];
      const next = current.includes(code)
        ? current.filter((c) => c !== code)
        : [...current, code];
      return { ...prev, allowedModules: next };
    });
  };

  const handleSaveRole = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanId = (editingRole ? editingRole.id : roleForm.id)
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_]/g, '_');
    if (!cleanId) {
      toast('Define un identificador válido para el rol.', 'error');
      return;
    }
    try {
      const db = getDb();
      const allowedModulesClean = Array.from(
        new Set((roleForm.allowedModules || []).map((m) => m.trim().toUpperCase()).filter(Boolean)),
      );
      await setDoc(
        doc(db, 'roles', cleanId),
        {
          roleId: cleanId,
          name: roleForm.name.trim(),
          shortTitle: roleForm.shortTitle.trim(),
          description: roleForm.description.trim(),
          level: Math.min(10, Math.max(1, Number(roleForm.level || 4))),
          canRead: Boolean(roleForm.canRead),
          canCreate: Boolean(roleForm.canCreate),
          canEdit: Boolean(roleForm.canEdit),
          canAuthorize: Boolean(roleForm.canAuthorize),
          canCancel: Boolean(roleForm.canCancel),
          canDownload: Boolean(roleForm.canDownload),
          canAdmin: cleanId === 'ADMIN_PRINCIPAL' ? true : Boolean(roleForm.canAdmin),
          canViewPrivateTasks: Boolean(roleForm.canViewPrivateTasks),
          canViewAmounts: Boolean(roleForm.canViewAmounts),
          allowedModules: allowedModulesClean,
          simpleMode: roleForm.simpleMode === undefined ? null : roleForm.simpleMode,
          isSystem: cleanId === 'ADMIN_PRINCIPAL' ? true : Boolean(roleForm.isSystem),
          active: true,
          ...(editingRole ? {} : { createdAt: serverTimestamp() }),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
      trackWrite(1);
      await logAuditEvent({
        module: 'ROLES',
        action: editingRole ? 'EDITAR_ROL' : 'CREAR_ROL',
        entityId: cleanId,
        summary: `Rol ${cleanId} actualizado (módulos: ${allowedModulesClean.length || 'perfil predeterminado'}, modo simple: ${String(roleForm.simpleMode ?? 'predeterminado')})`,
        actorEmail: email,
        actorName: userDoc?.fullName,
      });
      toast(`Rol ${cleanId} guardado.`, 'success');
      setRoleModalOpen(false);
      await loadRoles();
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    }
  };

  const handleDeleteRole = async (role: RoleDoc) => {
    if (role.id === 'ADMIN_PRINCIPAL') {
      toast('ADMIN_PRINCIPAL es un rol del sistema y no puede eliminarse.', 'error');
      return;
    }
    try {
      const db = getDb();
      await deleteDoc(doc(db, 'roles', role.id));
      trackWrite(1);
      toast(`Rol ${role.id} eliminado.`, 'success');
      await loadRoles();
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    }
  };

  const collectVisibleEmails = (extraEmail: string) => {
    const activeEmails = users.filter((u) => u.active).map((u) => u.email.toLowerCase());
    return mergeAdminEmails([...activeEmails, extraEmail]);
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const emailLower = (editingUserEmail || userForm.email).trim().toLowerCase();
    if (!emailLower || !emailLower.includes('@')) {
      toast('Ingresa un correo electrónico válido.', 'error');
      return;
    }
    try {
      const db = getDb();
      const batch = writeBatch(db);
      const userRef = doc(db, 'authorized_users', emailLower);
      const contactRef = doc(db, 'team_contacts', emailLower);

      batch.set(
        userRef,
        stripUndefined({
          email: emailLower,
          fullName: userForm.fullName.trim(),
          department: userForm.department.trim(),
          phone: userForm.phone.trim(),
          roleId: userForm.roleId,
          canViewAmounts: Boolean(userForm.canViewAmounts),
          active: Boolean(userForm.active),
          ...(editingUserEmail ? {} : { createdAt: serverTimestamp() }),
          updatedAt: serverTimestamp(),
        }),
        { merge: true },
      );

      // Sincronización exacta de team_contacts/{emailLower} para directorio de teléfonos y contacto rápido
      batch.set(contactRef, {
        email: emailLower,
        fullName: userForm.fullName.trim(),
        department: userForm.department.trim(),
        phone: userForm.phone.trim(),
        roleId: userForm.roleId,
        active: Boolean(userForm.active),
        visibleToEmails: collectVisibleEmails(emailLower),
        updatedAt: serverTimestamp(),
      });

      await batch.commit();
      trackWrite(2);
      await logAuditEvent({
        module: 'USUARIOS',
        action: editingUserEmail ? 'EDITAR_USUARIO' : 'CREAR_USUARIO',
        entityId: emailLower,
        summary: `Usuario ${emailLower} (${userForm.roleId}) sincronizado con team_contacts`,
        actorEmail: email,
        actorName: userDoc?.fullName,
      });
      toast('Usuario y contacto corporativo actualizados en lote.', 'success');
      setUserModalOpen(false);
      await loadUsers();
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    }
  };

  const handleToggleUserActive = async (u: AuthorizedUserDoc) => {
    try {
      const db = getDb();
      const batch = writeBatch(db);
      const nextActive = !u.active;
      const emailLower = u.email.toLowerCase();
      batch.set(
        doc(db, 'authorized_users', emailLower),
        { active: nextActive, updatedAt: serverTimestamp() },
        { merge: true },
      );
      batch.set(doc(db, 'team_contacts', emailLower), {
        email: emailLower,
        fullName: u.fullName,
        department: u.department,
        phone: u.phone || '',
        roleId: u.roleId,
        active: nextActive,
        visibleToEmails: collectVisibleEmails(emailLower),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      trackWrite(2);
      toast(`${u.fullName} ${nextActive ? 'reactivado' : 'revocado'}.`, 'success');
      await loadUsers();
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    }
  };

  const handleApproveRequest = async (req: AccessRequestDoc) => {
    const emailLower = (req.email || req.id).trim().toLowerCase();
    try {
      const db = getDb();
      const batch = writeBatch(db);
      const roleId = req.requestedRoleId || 'RESIDENTE_OBRA';
      const department = req.requestedDepartment || 'Operación';
      const phone = req.phone || '';

      batch.set(
        doc(db, 'authorized_users', emailLower),
        {
          email: emailLower,
          fullName: req.fullName || emailLower,
          department,
          phone,
          roleId,
          canViewAmounts: false,
          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );

      batch.set(doc(db, 'team_contacts', emailLower), {
        email: emailLower,
        fullName: req.fullName || emailLower,
        department,
        phone,
        roleId,
        active: true,
        visibleToEmails: collectVisibleEmails(emailLower),
        updatedAt: serverTimestamp(),
      });

      batch.set(
        doc(db, 'access_requests', req.id),
        {
          status: 'APROBADA',
          reviewedByEmail: email,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );

      await batch.commit();
      trackWrite(3);
      await logAuditEvent({
        module: 'SOLICITUDES',
        action: 'APROBAR_ACCESO',
        entityId: emailLower,
        summary: `Solicitud aprobada para ${emailLower} con rol ${roleId}`,
        actorEmail: email,
        actorName: userDoc?.fullName,
      });
      toast(`Acceso aprobado para ${emailLower}.`, 'success');
      await loadUsers();
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    }
  };

  const handleRejectRequest = async (req: AccessRequestDoc) => {
    try {
      const db = getDb();
      await setDoc(
        doc(db, 'access_requests', req.id),
        {
          status: 'RECHAZADA',
          reviewedByEmail: email,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
      trackWrite(1);
      toast(`Solicitud de ${req.email} rechazada.`, 'info');
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    }
  };

  const handleInitializeBase = async () => {
    setInitializingBase(true);
    try {
      const db = getDb();
      const batch = writeBatch(db);
      let ops = 0;

      // 1. Parámetros globales (fusiona conservando ediciones previas)
      const companyRef = doc(db, 'system_config', 'company');
      const existingCompany = await getDoc(companyRef);
      trackRead(1);
      const companyPatch: Record<string, unknown> = {
        companyName: companyName.trim() || 'espacio arquitectura',
        tagline: tagline.trim() || 'Diseño & Construcción',
        offlineSyncEnabled: Boolean(offlineSyncEnabled),
        activePhase: Math.min(12, Math.max(1, Number(activePhase || 1))),
        updatedByUid: firebaseUser?.uid || '',
        updatedAt: serverTimestamp(),
      };
      if (!existingCompany.exists()) {
        companyPatch.hiddenModules = [];
        companyPatch.moduleLabels = {};
        companyPatch.moduleShortLabels = {};
        companyPatch.dashboardHeadline = '';
        companyPatch.dashboardSubtitle = '';
        companyPatch.customCategories = [];
        companyPatch.customDepartments = [];
      }
      batch.set(companyRef, companyPatch, { merge: true });
      ops++;

      // 2. 5 Roles base EA v2.0.0 (COMPRAS con simpleMode: true y módulos reducidos)
      const baseRoles: Omit<RoleDoc, 'createdAt' | 'updatedAt'>[] = [
        {
          id: 'ADMIN_PRINCIPAL',
          roleId: 'ADMIN_PRINCIPAL',
          name: 'Administrador Principal',
          shortTitle: 'Dirección General',
          description: 'Control total del sistema EA y administración remota.',
          level: 1,
          canRead: true,
          canCreate: true,
          canEdit: true,
          canAuthorize: true,
          canCancel: true,
          canDownload: true,
          canAdmin: true,
          canViewPrivateTasks: true,
          canViewAmounts: true,
          allowedModules: [],
          simpleMode: false,
          isSystem: true,
          active: true,
        },
        {
          id: 'ADMIN_GENERAL',
          roleId: 'ADMIN_GENERAL',
          name: 'Administrador General',
          shortTitle: 'Administración General',
          description: 'Gestión operativa, financiera, compras y usuarios.',
          level: 2,
          canRead: true,
          canCreate: true,
          canEdit: true,
          canAuthorize: true,
          canCancel: true,
          canDownload: true,
          canAdmin: true,
          canViewPrivateTasks: true,
          canViewAmounts: true,
          allowedModules: [],
          simpleMode: false,
          isSystem: false,
          active: true,
        },
        {
          id: 'ADMINISTRADOR',
          roleId: 'ADMINISTRADOR',
          name: 'Administrador',
          shortTitle: 'Administración',
          description: 'Supervisión administrativa y autorización de operaciones.',
          level: 3,
          canRead: true,
          canCreate: true,
          canEdit: true,
          canAuthorize: true,
          canCancel: false,
          canDownload: true,
          canAdmin: true,
          canViewPrivateTasks: false,
          canViewAmounts: true,
          allowedModules: [],
          simpleMode: false,
          isSystem: false,
          active: true,
        },
        {
          id: 'RESIDENTE_OBRA',
          roleId: 'RESIDENTE_OBRA',
          name: 'Residente de Obra',
          shortTitle: 'Campo',
          description: 'Requisiciones, avances, asistencia y galería en campo.',
          level: 4,
          canRead: true,
          canCreate: true,
          canEdit: true,
          canAuthorize: false,
          canCancel: false,
          canDownload: true,
          canAdmin: false,
          canViewPrivateTasks: false,
          canViewAmounts: false,
          allowedModules: [],
          simpleMode: false,
          isSystem: false,
          active: true,
        },
        {
          id: 'COMPRAS',
          roleId: 'COMPRAS',
          name: 'Compras',
          shortTitle: 'Compras',
          description: 'Interfaz simplificada para requisiciones, compras y avisos.',
          level: 5,
          canRead: true,
          canCreate: true,
          canEdit: true,
          canAuthorize: false,
          canCancel: false,
          canDownload: true,
          canAdmin: false,
          canViewPrivateTasks: false,
          canViewAmounts: true,
          allowedModules: [...COMPRAS_DEFAULT_ALLOWED_MODULES],
          simpleMode: true,
          isSystem: false,
          active: true,
        },
      ];

      for (const r of baseRoles) {
        const { id, ...data } = r;
        batch.set(
          doc(db, 'roles', id),
          { ...data, updatedAt: serverTimestamp() },
          { merge: true },
        );
        ops++;
      }

      // 3. Admins raíz en authorized_users + team_contacts
      const rootVisible = mergeAdminEmails([...ROOT_ADMIN_EMAILS]);
      for (const adminEmail of ROOT_ADMIN_EMAILS) {
        const lower = adminEmail.toLowerCase();
        const isCurrent = lower === email;
        const displayName =
          isCurrent && userDoc?.fullName
            ? userDoc.fullName
            : lower === 'espacioarquitectura22@gmail.com'
              ? 'Dirección · Espacio Arquitectura'
              : 'Dirección General';

        batch.set(
          doc(db, 'authorized_users', lower),
          {
            email: lower,
            fullName: displayName,
            department: 'Dirección General',
            phone: isCurrent ? userDoc?.phone || '' : '',
            roleId: 'ADMIN_PRINCIPAL',
            canViewAmounts: true,
            active: true,
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        );
        batch.set(
          doc(db, 'team_contacts', lower),
          {
            email: lower,
            fullName: displayName,
            department: 'Dirección General',
            phone: isCurrent ? userDoc?.phone || '' : '',
            roleId: 'ADMIN_PRINCIPAL',
            active: true,
            visibleToEmails: rootVisible,
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        );
        ops += 2;
      }

      // 4. Contadores atómicos de folios (solo crea los faltantes)
      const counterCollections = [
        'requisition_counters',
        'purchase_counters',
        'payable_counters',
        'inventory_counters',
        'progress_counters',
        'task_counters',
      ] as const;

      const counterSnaps = await Promise.all(
        counterCollections.map((col) => getDoc(doc(db, col, 'global'))),
      );
      trackRead(counterSnaps.length);

      counterSnaps.forEach((snap, idx) => {
        if (!snap.exists()) {
          batch.set(doc(db, counterCollections[idx], 'global'), {
            nextSequence: 1,
            updatedAt: serverTimestamp(),
          });
          ops++;
        }
      });

      await batch.commit();
      trackWrite(ops);

      await logAuditEvent({
        module: 'CONFIGURACION',
        action: 'INICIALIZAR_BASE',
        entityId: 'bootstrap',
        summary:
          'Base inicializada con empresa, 5 roles base (COMPRAS en modo simple), admins raíz y contadores faltantes.',
        actorEmail: email,
        actorName: userDoc?.fullName,
      });

      setCompanyConfigLocal({
        ...companyConfig,
        companyName: companyName.trim() || 'espacio arquitectura',
        tagline: tagline.trim() || 'Diseño & Construcción',
        offlineSyncEnabled: Boolean(offlineSyncEnabled),
        activePhase: Math.min(12, Math.max(1, Number(activePhase || 1))),
        updatedByUid: firebaseUser?.uid,
      });
      toast('Base EA inicializada (5 roles, empresa, admins raíz y contadores).', 'success');
      await Promise.all([loadRoles(), loadUsers()]);
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    } finally {
      setInitializingBase(false);
    }
  };

  const pendingReqCount = requests.filter((r) => r.status === 'PENDIENTE').length;

  return (
    <div className="space-y-6">
      <ModuleHeader
        title="Empresa, Control Remoto y Roles"
        description="Edición remota en tiempo real para la app móvil Android EA v2.0.0 sin recompilar. Cada cambio en usuarios se sincroniza en lote con team_contacts."
        onRefresh={() => {
          void loadRoles();
          void loadUsers();
        }}
        refreshing={loading}
        actions={
          <button
            type="button"
            onClick={handleInitializeBase}
            disabled={initializingBase}
            className="ea-btn-secondary"
            title="Crea empresa, 5 roles base, admins raíz y contadores faltantes sin sobrescribir secuencias existentes"
          >
            <Database className="w-3.5 h-3.5" />
            <span>{initializingBase ? 'Inicializando…' : 'Inicializar base EA'}</span>
          </button>
        }
      />

      {error && <ErrorBanner message={error} />}

      <SegmentedTabs<ConfigTab>
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'company', label: 'Identidad e Inicio' },
          { id: 'modules', label: 'Módulos y Etiquetas', count: hiddenModules.length },
          {
            id: 'catalogs',
            label: 'Catálogos',
            count: customCategories.length + customDepartments.length,
          },
          { id: 'roles', label: 'Roles y Permisos', count: roles.length },
          { id: 'requests', label: 'Solicitudes', count: pendingReqCount },
          { id: 'users', label: 'Usuarios', count: users.length },
        ]}
      />

      {tab === 'company' && (
        <form onSubmit={handleSaveCompany} className="ea-card p-6 max-w-2xl space-y-5">
          <div>
            <h2 className="font-display text-2xl font-semibold">system_config/company</h2>
            <p className="text-xs text-[#666666] dark:text-[#C8C8C8] mt-0.5">
              Textos de marca e inicio móvil leídos en tiempo real por todos los usuarios autorizados.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="ea-label">Nombre de la empresa (companyName)</label>
              <input
                className="ea-input"
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="ea-label">Fase activa (1 a 12)</label>
              <input
                type="number"
                min={1}
                max={12}
                className="ea-input font-mono"
                value={activePhase}
                onChange={(e) => setActivePhase(Number(e.target.value))}
                required
              />
            </div>
          </div>
          <div>
            <label className="ea-label">Lema institucional (tagline)</label>
            <input
              className="ea-input"
              value={tagline}
              onChange={(e) => setTagline(e.target.value)}
            />
          </div>
          <div className="border-t border-[#E5E5E5] dark:border-[#2B2B2B] pt-4 space-y-4">
            <div>
              <label className="ea-label">Título principal del inicio móvil (dashboardHeadline)</label>
              <input
                className="ea-input"
                value={dashboardHeadline}
                onChange={(e) => setDashboardHeadline(e.target.value)}
                placeholder="Vacío = saludo predeterminado en móvil"
              />
            </div>
            <div>
              <label className="ea-label">Subtítulo del inicio móvil (dashboardSubtitle)</label>
              <input
                className="ea-input"
                value={dashboardSubtitle}
                onChange={(e) => setDashboardSubtitle(e.target.value)}
                placeholder="Vacío = descripción predeterminada en móvil"
              />
            </div>
          </div>
          <label className="flex items-center gap-3 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={offlineSyncEnabled}
              onChange={(e) => setOfflineSyncEnabled(e.target.checked)}
              className="w-4 h-4 accent-[#1A1A1A] dark:accent-[#FFFFFF]"
            />
            <span className="text-xs text-[#0F0F0F] dark:text-[#FFFFFF]">
              Habilitar sincronización y caché offline en la app móvil Android (offlineSyncEnabled)
            </span>
          </label>
          <div className="pt-2">
            <button type="submit" disabled={savingCompany} className="ea-btn-primary">
              <Save className="w-3.5 h-3.5" />
              <span>{savingCompany ? 'Guardando…' : 'Guardar configuración remota'}</span>
            </button>
          </div>
        </form>
      )}

      {tab === 'modules' && (
        <div className="ea-card p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-2xl font-semibold">
                Visibilidad y nombres de módulos móviles
              </h2>
              <p className="text-xs text-[#666666] dark:text-[#C8C8C8] mt-0.5">
                Controla <span className="font-mono">hiddenModules</span>,{' '}
                <span className="font-mono">moduleLabels</span> y{' '}
                <span className="font-mono">moduleShortLabels</span>. En Android,{' '}
                <span className="font-mono">DASHBOARD</span> y{' '}
                <span className="font-mono">ADMINISTRACION</span> permanecen protegidos para
                administradores.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleSaveCompany()}
              disabled={savingCompany}
              className="ea-btn-primary"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{savingCompany ? 'Guardando…' : 'Guardar cambios'}</span>
            </button>
          </div>

          <div className="overflow-x-auto border border-[#D6D6D6] dark:border-[#2B2B2B]">
            <table className="w-full">
              <thead>
                <tr className="bg-[#F7F7F7] dark:bg-[#141414]">
                  <th className="ea-th">Código (AppModule)</th>
                  <th className="ea-th">Estado global</th>
                  <th className="ea-th">Título completo (moduleLabels)</th>
                  <th className="ea-th">Etiqueta corta menú/dock (moduleShortLabels)</th>
                </tr>
              </thead>
              <tbody>
                {APP_MODULES.map((m) => {
                  const isHidden = hiddenModules.includes(m.code);
                  const isProtected = 'adminProtected' in m && m.adminProtected;
                  return (
                    <tr key={m.code} className="hover:bg-[#F7F7F7] dark:hover:bg-[#242424]">
                      <td className="ea-td">
                        <div className="flex items-center gap-2 font-mono text-xs text-[#0F0F0F] dark:text-[#FFFFFF]">
                          <span>{m.code}</span>
                          {isProtected && (
                            <span
                              title="Protegido para administradores en la app Android"
                              className="inline-flex items-center gap-1 text-[10px] text-[#666666] dark:text-[#9A9A9A]"
                            >
                              <Shield className="w-3 h-3" />
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#666666] dark:text-[#9A9A9A]">
                          Predeterminado: {m.label}
                        </div>
                      </td>
                      <td className="ea-td whitespace-nowrap">
                        <label className="inline-flex items-center gap-2 text-xs cursor-pointer select-none">
                          <input
                            type="checkbox"
                            className="w-4 h-4 accent-[#1A1A1A] dark:accent-[#FFFFFF]"
                            checked={isHidden}
                            onChange={() => toggleHiddenModule(m.code)}
                          />
                          <span className={isHidden ? 'font-semibold text-[#8F3F3A] dark:text-[#DA8C86]' : 'text-[#666666] dark:text-[#C8C8C8]'}>
                            {isHidden ? 'Oculto' : 'Visible'}
                          </span>
                        </label>
                      </td>
                      <td className="ea-td min-w-[200px]">
                        <input
                          className="ea-input !py-1.5 !text-xs"
                          value={moduleLabels[m.code] || ''}
                          onChange={(e) =>
                            setModuleLabels((prev) => ({ ...prev, [m.code]: e.target.value }))
                          }
                          placeholder={m.label}
                        />
                      </td>
                      <td className="ea-td min-w-[160px]">
                        <input
                          className="ea-input !py-1.5 !text-xs"
                          value={moduleShortLabels[m.code] || ''}
                          onChange={(e) =>
                            setModuleShortLabels((prev) => ({
                              ...prev,
                              [m.code]: e.target.value,
                            }))
                          }
                          placeholder={m.shortLabel}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'catalogs' && (
        <div className="space-y-6">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => void handleSaveCompany()}
              disabled={savingCompany}
              className="ea-btn-primary"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{savingCompany ? 'Guardando…' : 'Guardar catálogos'}</span>
            </button>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="ea-card p-6 space-y-4">
              <div>
                <h2 className="font-display text-2xl font-semibold">Categorías personalizadas</h2>
                <p className="text-xs text-[#666666] dark:text-[#C8C8C8] mt-0.5">
                  <span className="font-mono">customCategories</span> para inventario y gastos en la
                  app móvil.
                </p>
              </div>
              <div className="flex gap-2">
                <input
                  className="ea-input"
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addCategory();
                    }
                  }}
                  placeholder="Ej. Acabados, Eléctrico, Plomería…"
                />
                <button type="button" onClick={addCategory} className="ea-btn-secondary">
                  <Plus className="w-3.5 h-3.5" />
                  <span>Agregar</span>
                </button>
              </div>
              {customCategories.length === 0 ? (
                <p className="text-xs text-[#666666] dark:text-[#9A9A9A] py-3">
                  Sin categorías personalizadas aún. La app usará sus opciones base hasta que
                  agregues una.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {customCategories.map((cat) => (
                    <span
                      key={cat}
                      className="inline-flex items-center gap-2 border border-[#D6D6D6] dark:border-[#3A3A3A] bg-[#F7F7F7] dark:bg-[#2B2B2B] px-3 py-1.5 text-xs text-[#0F0F0F] dark:text-[#FFFFFF]"
                    >
                      <span>{cat}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setCustomCategories((prev) => prev.filter((item) => item !== cat))
                        }
                        className="text-[#666666] hover:text-[#8F3F3A] dark:text-[#C8C8C8] cursor-pointer"
                        aria-label={`Quitar ${cat}`}
                      >
                        <XIcon className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </section>

            <section className="ea-card p-6 space-y-4">
              <div>
                <h2 className="font-display text-2xl font-semibold">Departamentos personalizados</h2>
                <p className="text-xs text-[#666666] dark:text-[#C8C8C8] mt-0.5">
                  <span className="font-mono">customDepartments</span> para usuarios y equipo
                  corporativo.
                </p>
              </div>
              <div className="flex gap-2">
                <input
                  className="ea-input"
                  value={newDepartment}
                  onChange={(e) => setNewDepartment(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addDepartment();
                    }
                  }}
                  placeholder="Ej. Arquitectura, Obra, Compras, Administración…"
                />
                <button type="button" onClick={addDepartment} className="ea-btn-secondary">
                  <Plus className="w-3.5 h-3.5" />
                  <span>Agregar</span>
                </button>
              </div>
              {customDepartments.length === 0 ? (
                <p className="text-xs text-[#666666] dark:text-[#9A9A9A] py-3">
                  Sin departamentos personalizados aún.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {customDepartments.map((dept) => (
                    <span
                      key={dept}
                      className="inline-flex items-center gap-2 border border-[#D6D6D6] dark:border-[#3A3A3A] bg-[#F7F7F7] dark:bg-[#2B2B2B] px-3 py-1.5 text-xs text-[#0F0F0F] dark:text-[#FFFFFF]"
                    >
                      <span>{dept}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setCustomDepartments((prev) => prev.filter((item) => item !== dept))
                        }
                        className="text-[#666666] hover:text-[#8F3F3A] dark:text-[#C8C8C8] cursor-pointer"
                        aria-label={`Quitar ${dept}`}
                      >
                        <XIcon className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {tab === 'roles' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button type="button" onClick={openNewRole} className="ea-btn-primary">
              <Plus className="w-3.5 h-3.5" />
              <span>Nuevo rol</span>
            </button>
          </div>
          {roles.length === 0 ? (
            <EmptyState
              title="Sin roles cargados"
              description="Pulsa Inicializar base EA para crear los 5 roles base (incluyendo COMPRAS en modo simple) o crea un rol manualmente."
              action={
                <button type="button" onClick={openNewRole} className="ea-btn-accent">
                  Crear primer rol
                </button>
              }
            />
          ) : (
            <div className="ea-card overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr>
                    <th className="ea-th">Nivel</th>
                    <th className="ea-th">ID</th>
                    <th className="ea-th">Nombre y descripción</th>
                    <th className="ea-th">Módulos / Modo móvil</th>
                    <th className="ea-th">Permisos activos</th>
                    <th className="ea-th text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {roles.map((r) => {
                    const activePerms = PERMISSION_LABELS.filter((p) => Boolean(r[p.key])).map(
                      (p) => p.label,
                    );
                    const allowedCount = r.allowedModules?.length || 0;
                    return (
                      <tr key={r.id} className="hover:bg-[#F7F7F7] dark:hover:bg-[#242424]">
                        <td className="ea-td font-mono">{r.level}</td>
                        <td className="ea-td font-mono text-[#0F0F0F] dark:text-[#FFFFFF]">
                          {r.id}
                        </td>
                        <td className="ea-td">
                          <div className="font-semibold">{r.name}</div>
                          <div className="text-[11px] text-[#666666] dark:text-[#9A9A9A]">
                            {r.shortTitle} · {r.description}
                          </div>
                        </td>
                        <td className="ea-td text-[11px]">
                          <div className="font-mono text-[#0F0F0F] dark:text-[#FFFFFF]">
                            {allowedCount > 0 ? `${allowedCount} módulos` : 'Perfil predeterminado'}
                          </div>
                          <div className="text-[#666666] dark:text-[#9A9A9A]">
                            {r.simpleMode === true
                              ? 'Modo simple: Sí'
                              : r.simpleMode === false
                                ? 'Modo simple: No'
                                : 'Modo: Auto'}
                          </div>
                        </td>
                        <td className="ea-td text-[11px] text-[#666666] dark:text-[#C8C8C8] max-w-xs">
                          {activePerms.join(' · ') || 'Sin permisos'}
                        </td>
                        <td className="ea-td text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openEditRole(r)}
                            className="ea-btn-secondary !px-2.5 !py-1.5 mr-1.5"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            <span>Editar</span>
                          </button>
                          {r.id !== 'ADMIN_PRINCIPAL' && (
                            <button
                              type="button"
                              onClick={() => handleDeleteRole(r)}
                              className="ea-btn-danger !px-2.5 !py-1.5"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'requests' && (
        <div className="space-y-4">
          {requests.length === 0 ? (
            <EmptyState
              title="Sin solicitudes de acceso"
              description="Cuando un integrante solicite ingreso desde la app móvil Android, aparecerá aquí en tiempo real."
            />
          ) : (
            <div className="ea-card overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr>
                    <th className="ea-th">Solicitante</th>
                    <th className="ea-th">Área / Rol solicitado</th>
                    <th className="ea-th">Teléfono</th>
                    <th className="ea-th">Estatus</th>
                    <th className="ea-th text-right">Resolución</th>
                  </tr>
                </thead>
                <tbody>
                  {requests.map((req) => (
                    <tr key={req.id}>
                      <td className="ea-td">
                        <div className="font-semibold">{req.fullName || 'Sin nombre'}</div>
                        <div className="font-mono text-[11px] text-[#666666] dark:text-[#9A9A9A]">
                          {req.email || req.id}
                        </div>
                      </td>
                      <td className="ea-td">
                        {req.requestedDepartment || 'General'} ·{' '}
                        {req.requestedRoleId || 'RESIDENTE_OBRA'}
                      </td>
                      <td className="ea-td font-mono">{req.phone || '—'}</td>
                      <td className="ea-td">
                        <StatusText label={req.status} tone={statusToneFor(req.status)} />
                      </td>
                      <td className="ea-td text-right whitespace-nowrap">
                        {req.status === 'PENDIENTE' && (
                          <div className="inline-flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleApproveRequest(req)}
                              className="ea-btn-sage !px-2.5 !py-1.5"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Aprobar</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRejectRequest(req)}
                              className="ea-btn-danger !px-2.5 !py-1.5"
                            >
                              <XIcon className="w-3.5 h-3.5" />
                              <span>Rechazar</span>
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'users' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => {
                setEditingUserEmail(null);
                setUserForm({
                  email: '',
                  fullName: '',
                  department: customDepartments[0] || '',
                  phone: '',
                  roleId: roles[0]?.id || 'RESIDENTE_OBRA',
                  canViewAmounts: false,
                  active: true,
                });
                setUserModalOpen(true);
              }}
              className="ea-btn-primary"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Alta de usuario</span>
            </button>
          </div>

          {users.length === 0 ? (
            <EmptyState
              title="Sin usuarios registrados"
              description="Registra al equipo corporativo para habilitar su acceso y sincronizar sus teléfonos en team_contacts."
            />
          ) : (
            <div className="ea-card overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr>
                    <th className="ea-th">Integrante</th>
                    <th className="ea-th">Departamento</th>
                    <th className="ea-th">Teléfono</th>
                    <th className="ea-th">Rol</th>
                    <th className="ea-th">Montos</th>
                    <th className="ea-th">Estado</th>
                    <th className="ea-th text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id} className="hover:bg-[#F7F7F7] dark:hover:bg-[#242424]">
                      <td className="ea-td">
                        <div className="font-semibold">{u.fullName}</div>
                        <div className="font-mono text-[11px] text-[#666666] dark:text-[#9A9A9A]">
                          {u.email}
                        </div>
                      </td>
                      <td className="ea-td">{u.department || '—'}</td>
                      <td className="ea-td font-mono">{u.phone || '—'}</td>
                      <td className="ea-td font-mono text-[#0F0F0F] dark:text-[#FFFFFF]">
                        {u.roleId}
                      </td>
                      <td className="ea-td">{u.canViewAmounts ? 'Sí' : 'No'}</td>
                      <td className="ea-td">
                        <StatusText
                          label={u.active ? 'ACTIVO' : 'REVOCADO'}
                          tone={u.active ? 'sage' : 'terracotta'}
                        />
                      </td>
                      <td className="ea-td text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingUserEmail(u.email);
                            setUserForm({
                              email: u.email,
                              fullName: u.fullName,
                              department: u.department,
                              phone: u.phone || '',
                              roleId: u.roleId,
                              canViewAmounts: Boolean(u.canViewAmounts),
                              active: Boolean(u.active),
                            });
                            setUserModalOpen(true);
                          }}
                          className="ea-btn-secondary !px-2.5 !py-1.5 mr-1.5"
                        >
                          Editar
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleUserActive(u)}
                          className={
                            u.active
                              ? 'ea-btn-danger !px-2.5 !py-1.5'
                              : 'ea-btn-sage !px-2.5 !py-1.5'
                          }
                        >
                          {u.active ? 'Revocar' : 'Activar'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Modal Rol */}
      <Modal
        open={roleModalOpen}
        title={editingRole ? `Editar rol ${editingRole.id}` : 'Nuevo rol dinámico'}
        subtitle="Controla los 9 permisos, módulos visibles (allowedModules) y modo simplificado (simpleMode) sin recompilar la app."
        onClose={() => setRoleModalOpen(false)}
        maxWidth="max-w-3xl"
      >
        <form onSubmit={handleSaveRole} className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="ea-label">Identificador (ID)</label>
              <input
                className="ea-input font-mono uppercase"
                value={roleForm.id}
                disabled={Boolean(editingRole)}
                onChange={(e) => setRoleForm({ ...roleForm, id: e.target.value })}
                placeholder="EJ. SUPERVISOR_OBRA"
                required
              />
            </div>
            <div>
              <label className="ea-label">Título corto</label>
              <input
                className="ea-input"
                value={roleForm.shortTitle}
                onChange={(e) => setRoleForm({ ...roleForm, shortTitle: e.target.value })}
                required
              />
            </div>
            <div>
              <label className="ea-label">Nivel jerárquico</label>
              <input
                type="number"
                min={1}
                max={10}
                className="ea-input font-mono"
                value={roleForm.level}
                onChange={(e) => setRoleForm({ ...roleForm, level: Number(e.target.value) })}
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="ea-label">Nombre completo del puesto</label>
              <input
                className="ea-input"
                value={roleForm.name}
                onChange={(e) => setRoleForm({ ...roleForm, name: e.target.value })}
                required
              />
            </div>
            <div>
              <label className="ea-label">Modo móvil simplificado (simpleMode)</label>
              <select
                className="ea-input"
                value={
                  roleForm.simpleMode === true
                    ? 'true'
                    : roleForm.simpleMode === false
                      ? 'false'
                      : 'auto'
                }
                onChange={(e) => {
                  const val = e.target.value;
                  setRoleForm({
                    ...roleForm,
                    simpleMode: val === 'true' ? true : val === 'false' ? false : null,
                  });
                }}
              >
                <option value="auto">Automático (predeterminado Android)</option>
                <option value="true">Activado — acción rápida (ej. Compras)</option>
                <option value="false">Desactivado — interfaz completa</option>
              </select>
            </div>
          </div>
          <div>
            <label className="ea-label">Descripción</label>
            <textarea
              className="ea-input min-h-[60px]"
              value={roleForm.description}
              onChange={(e) => setRoleForm({ ...roleForm, description: e.target.value })}
            />
          </div>
          <div>
            <p className="ea-label">Permisos (9 banderas)</p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1">
              {PERMISSION_LABELS.map((perm) => (
                <label
                  key={perm.key}
                  className="flex items-center gap-2 border border-[#D6D6D6] dark:border-[#2B2B2B] px-3 py-2 text-xs cursor-pointer"
                >
                  <input
                    type="checkbox"
                    className="accent-[#1A1A1A] dark:accent-[#FFFFFF]"
                    checked={Boolean(roleForm[perm.key])}
                    disabled={roleForm.id === 'ADMIN_PRINCIPAL' && perm.key === 'canAdmin'}
                    onChange={(e) =>
                      setRoleForm({ ...roleForm, [perm.key]: e.target.checked })
                    }
                  />
                  <span>{perm.label}</span>
                </label>
              ))}
            </div>
          </div>
          <div className="border-t border-[#E5E5E5] dark:border-[#2B2B2B] pt-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <p className="ea-label !mb-0">Módulos permitidos (allowedModules)</p>
                <p className="text-[11px] text-[#666666] dark:text-[#9A9A9A]">
                  Si dejas la lista vacía, Android aplica el perfil predeterminado de este rol.
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setRoleForm((prev) => ({
                      ...prev,
                      allowedModules: [...COMPRAS_DEFAULT_ALLOWED_MODULES],
                      simpleMode: true,
                    }))
                  }
                  className="ea-btn-secondary !px-2.5 !py-1 !text-[11px]"
                >
                  Preset Compras
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setRoleForm((prev) => ({
                      ...prev,
                      allowedModules: APP_MODULES.map((m) => m.code),
                    }))
                  }
                  className="ea-btn-secondary !px-2.5 !py-1 !text-[11px]"
                >
                  Todos
                </button>
                <button
                  type="button"
                  onClick={() => setRoleForm((prev) => ({ ...prev, allowedModules: [] }))}
                  className="ea-btn-secondary !px-2.5 !py-1 !text-[11px]"
                >
                  Limpiar
                </button>
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {APP_MODULES.map((mod) => {
                const checked = (roleForm.allowedModules || []).includes(mod.code);
                return (
                  <label
                    key={mod.code}
                    className={`flex items-center gap-2 border px-3 py-2 text-xs cursor-pointer transition-colors ${
                      checked
                        ? 'border-[#1A1A1A] dark:border-[#FFFFFF] bg-[#F3F3F3] dark:bg-[#2B2B2B]'
                        : 'border-[#D6D6D6] dark:border-[#2B2B2B]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      className="accent-[#1A1A1A] dark:accent-[#FFFFFF]"
                      checked={checked}
                      onChange={() => toggleRoleAllowedModule(mod.code)}
                    />
                    <div className="min-w-0">
                      <div className="font-mono text-[10px] truncate">{mod.code}</div>
                      <div className="text-[11px] text-[#666666] dark:text-[#9A9A9A] truncate">
                        {mod.label}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setRoleModalOpen(false)}
              className="ea-btn-secondary"
            >
              Cancelar
            </button>
            <button type="submit" className="ea-btn-primary">
              Guardar rol
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Usuario */}
      <Modal
        open={userModalOpen}
        title={editingUserEmail ? 'Editar usuario autorizado' : 'Alta de usuario'}
        subtitle="Sincroniza automáticamente su ficha en team_contacts para directorio telefónico y contacto rápido."
        onClose={() => setUserModalOpen(false)}
      >
        <form onSubmit={handleSaveUser} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="ea-label">Correo electrónico</label>
              <input
                type="email"
                className="ea-input font-mono"
                value={userForm.email}
                disabled={Boolean(editingUserEmail)}
                onChange={(e) => setUserForm({ ...userForm, email: e.target.value })}
                required
              />
            </div>
            <div>
              <label className="ea-label">Nombre completo</label>
              <input
                className="ea-input"
                value={userForm.fullName}
                onChange={(e) => setUserForm({ ...userForm, fullName: e.target.value })}
                required
              />
            </div>
            <div>
              <label className="ea-label">Departamento</label>
              <input
                className="ea-input"
                list="ea-custom-departments"
                value={userForm.department}
                onChange={(e) => setUserForm({ ...userForm, department: e.target.value })}
              />
              {customDepartments.length > 0 && (
                <datalist id="ea-custom-departments">
                  {customDepartments.map((d) => (
                    <option key={d} value={d} />
                  ))}
                </datalist>
              )}
            </div>
            <div>
              <label className="ea-label">Teléfono (contacto rápido en app)</label>
              <input
                className="ea-input font-mono"
                value={userForm.phone}
                onChange={(e) => setUserForm({ ...userForm, phone: e.target.value })}
                placeholder="+52 ..."
              />
            </div>
            <div>
              <label className="ea-label">Rol asignado</label>
              <select
                className="ea-input"
                value={userForm.roleId}
                onChange={(e) => setUserForm({ ...userForm, roleId: e.target.value })}
              >
                {roles.length > 0 ? (
                  roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} ({r.id})
                    </option>
                  ))
                ) : (
                  <>
                    <option value="ADMIN_PRINCIPAL">ADMIN_PRINCIPAL</option>
                    <option value="ADMIN_GENERAL">ADMIN_GENERAL</option>
                    <option value="ADMINISTRADOR">ADMINISTRADOR</option>
                    <option value="RESIDENTE_OBRA">RESIDENTE_OBRA</option>
                    <option value="COMPRAS">COMPRAS</option>
                  </>
                )}
              </select>
            </div>
            <div className="flex flex-col justify-end gap-2 pb-1">
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  className="accent-[#1A1A1A] dark:accent-[#FFFFFF]"
                  checked={userForm.canViewAmounts}
                  onChange={(e) =>
                    setUserForm({ ...userForm, canViewAmounts: e.target.checked })
                  }
                />
                <span>Puede ver montos financieros</span>
              </label>
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  className="accent-[#4E7A66]"
                  checked={userForm.active}
                  onChange={(e) => setUserForm({ ...userForm, active: e.target.checked })}
                />
                <span>Cuenta activa</span>
              </label>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setUserModalOpen(false)}
              className="ea-btn-secondary"
            >
              Cancelar
            </button>
            <button type="submit" className="ea-btn-primary">
              Guardar y sincronizar
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
