import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { getFirebaseServices, isFirebaseConfigured } from '@/src/services/firebase';
import { trackRead } from '@/src/services/quotaTracker';
import { invalidateCache } from '@/src/services/firestoreCache';
import {
  ADMIN_ROLE_IDS,
  ROOT_ADMIN_EMAILS,
  type AuthorizedUserDoc,
  type RoleDoc,
  type SystemConfigCompany,
} from '@/src/types/ea';

export type AuthStatus =
  | 'loading'
  | 'unconfigured'
  | 'signed_out'
  | 'denied'
  | 'authorized';

interface AuthContextValue {
  status: AuthStatus;
  firebaseUser: User | null;
  email: string;
  userDoc: AuthorizedUserDoc | null;
  roleDoc: RoleDoc | null;
  companyConfig: SystemConfigCompany;
  deniedReason: string;
  error: string | null;
  isRootAdmin: boolean;
  signInWithGoogle: () => Promise<void>;
  logout: () => Promise<void>;
  refreshCompanyConfig: () => Promise<void>;
  setCompanyConfigLocal: (cfg: SystemConfigCompany) => void;
}

const DEFAULT_COMPANY: SystemConfigCompany = {
  companyName: 'espacio arquitectura',
  tagline: 'Diseño & Construcción',
  hiddenModules: [],
  moduleLabels: {},
  moduleShortLabels: {},
  dashboardHeadline: '',
  dashboardSubtitle: '',
  customCategories: [],
  customDepartments: [],
  offlineSyncEnabled: true,
  activePhase: 1,
};

function parseStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((v) => String(v || '').trim()).filter(Boolean);
}

function parseStringMap(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const result: Record<string, string> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const cleanKey = k.trim().toUpperCase();
    const cleanVal = String(v ?? '').trim();
    if (cleanKey && cleanVal) result[cleanKey] = cleanVal;
  }
  return result;
}

function normalizeCompanyConfig(d: Record<string, unknown>): SystemConfigCompany {
  return {
    companyName: String(d.companyName || DEFAULT_COMPANY.companyName),
    tagline: String(d.tagline || DEFAULT_COMPANY.tagline),
    hiddenModules: parseStringArray(d.hiddenModules).map((m) => m.toUpperCase()),
    moduleLabels: parseStringMap(d.moduleLabels),
    moduleShortLabels: parseStringMap(d.moduleShortLabels),
    dashboardHeadline: String(d.dashboardHeadline || ''),
    dashboardSubtitle: String(d.dashboardSubtitle || ''),
    customCategories: parseStringArray(d.customCategories),
    customDepartments: parseStringArray(d.customDepartments),
    offlineSyncEnabled: Boolean(d.offlineSyncEnabled ?? true),
    activePhase: Number(d.activePhase || 1),
    updatedByUid: d.updatedByUid ? String(d.updatedByUid) : undefined,
    updatedAt: d.updatedAt as SystemConfigCompany['updatedAt'],
  };
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>(
    isFirebaseConfigured ? 'loading' : 'unconfigured',
  );
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [userDoc, setUserDoc] = useState<AuthorizedUserDoc | null>(null);
  const [roleDoc, setRoleDoc] = useState<RoleDoc | null>(null);
  const [companyConfig, setCompanyConfig] = useState<SystemConfigCompany>(DEFAULT_COMPANY);
  const [deniedReason, setDeniedReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  const email = (firebaseUser?.email || '').trim().toLowerCase();
  const isRootAdmin = ROOT_ADMIN_EMAILS.includes(email as (typeof ROOT_ADMIN_EMAILS)[number]);

  const validateAndLoadSession = useCallback(async (user: User | null) => {
    setFirebaseUser(user);
    setError(null);
    setDeniedReason('');

    if (!user) {
      setUserDoc(null);
      setRoleDoc(null);
      setStatus('signed_out');
      return;
    }

    const services = getFirebaseServices();
    if (!services) {
      setStatus('unconfigured');
      return;
    }

    const emailLower = (user.email || '').trim().toLowerCase();
    const isRoot = ROOT_ADMIN_EMAILS.includes(emailLower as (typeof ROOT_ADMIN_EMAILS)[number]);

    try {
      // Carga mínima de arranque: 3 lecturas puntuales (authorized_users, roles, system_config)
      const [authSnap, companySnap] = await Promise.all([
        getDoc(doc(services.db, 'authorized_users', emailLower)),
        getDoc(doc(services.db, 'system_config', 'company')),
      ]);
      trackRead(2);

      if (companySnap.exists()) {
        setCompanyConfig(normalizeCompanyConfig(companySnap.data() as Record<string, unknown>));
      }

      let resolvedUser: AuthorizedUserDoc | null = null;
      if (authSnap.exists()) {
        const d = authSnap.data();
        resolvedUser = {
          id: authSnap.id,
          email: String(d.email || emailLower).toLowerCase(),
          fullName: String(d.fullName || user.displayName || emailLower),
          department: String(d.department || 'Dirección'),
          phone: String(d.phone || ''),
          roleId: String(d.roleId || 'ADMIN_PRINCIPAL'),
          canViewAmounts: Boolean(d.canViewAmounts ?? true),
          active: Boolean(d.active ?? false),
          createdAt: d.createdAt,
          updatedAt: d.updatedAt,
        };
      } else if (isRoot) {
        resolvedUser = {
          id: emailLower,
          email: emailLower,
          fullName: user.displayName || 'Dirección General',
          department: 'Dirección General',
          phone: '',
          roleId: 'ADMIN_PRINCIPAL',
          canViewAmounts: true,
          active: true,
        };
      }

      if (!isRoot && (!resolvedUser || !resolvedUser.active)) {
        setUserDoc(resolvedUser);
        setRoleDoc(null);
        setDeniedReason(
          resolvedUser
            ? 'Tu cuenta está desactivada temporalmente en authorized_users.'
            : 'Tu correo no está registrado como usuario autorizado de EA · Espacio Arquitectura.',
        );
        setStatus('denied');
        return;
      }

      const targetRoleId = resolvedUser?.roleId || 'ADMIN_PRINCIPAL';
      const roleSnap = await getDoc(doc(services.db, 'roles', targetRoleId));
      trackRead(1);

      let resolvedRole: RoleDoc | null = null;
      if (roleSnap.exists()) {
        const r = roleSnap.data();
        resolvedRole = {
          id: roleSnap.id,
          roleId: String(r.roleId || roleSnap.id),
          name: String(r.name || roleSnap.id),
          shortTitle: String(r.shortTitle || roleSnap.id),
          description: String(r.description || ''),
          level: Number(r.level || 1),
          canRead: Boolean(r.canRead ?? true),
          canCreate: Boolean(r.canCreate ?? false),
          canEdit: Boolean(r.canEdit ?? false),
          canAuthorize: Boolean(r.canAuthorize ?? false),
          canCancel: Boolean(r.canCancel ?? false),
          canDownload: Boolean(r.canDownload ?? false),
          canAdmin: Boolean(r.canAdmin ?? false),
          canViewPrivateTasks: Boolean(r.canViewPrivateTasks ?? false),
          canViewAmounts: Boolean(r.canViewAmounts ?? false),
          allowedModules: parseStringArray(r.allowedModules).map((m) => m.toUpperCase()),
          simpleMode: typeof r.simpleMode === 'boolean' ? r.simpleMode : null,
          isSystem: Boolean(r.isSystem ?? false),
          active: Boolean(r.active ?? true),
        };
      } else if (isRoot) {
        resolvedRole = {
          id: 'ADMIN_PRINCIPAL',
          roleId: 'ADMIN_PRINCIPAL',
          name: 'Administrador Principal',
          shortTitle: 'Dirección General',
          description: 'Control total del sistema EA.',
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
          isSystem: true,
          active: true,
        };
      }

      const isAdminRole =
        Boolean(resolvedRole?.canAdmin) ||
        ADMIN_ROLE_IDS.includes(targetRoleId as (typeof ADMIN_ROLE_IDS)[number]);

      if (!isRoot && !isAdminRole) {
        setUserDoc(resolvedUser);
        setRoleDoc(resolvedRole);
        setDeniedReason(
          `Tu rol actual (${resolvedRole?.name || targetRoleId}) no cuenta con permiso administrativo (canAdmin) para acceder al panel web.`,
        );
        setStatus('denied');
        return;
      }

      setUserDoc(resolvedUser);
      setRoleDoc(resolvedRole);
      setStatus('authorized');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al validar sesión en Firestore.');
      if (isRoot) {
        setUserDoc({
          id: emailLower,
          email: emailLower,
          fullName: user.displayName || 'Dirección General',
          department: 'Dirección General',
          phone: '',
          roleId: 'ADMIN_PRINCIPAL',
          canViewAmounts: true,
          active: true,
        });
        setRoleDoc({
          id: 'ADMIN_PRINCIPAL',
          roleId: 'ADMIN_PRINCIPAL',
          name: 'Administrador Principal',
          shortTitle: 'Dirección General',
          description: 'Acceso de emergencia Root Admin',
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
          isSystem: true,
          active: true,
        });
        setStatus('authorized');
      } else {
        setDeniedReason('No se pudo verificar tus permisos de administrador en Firestore.');
        setStatus('denied');
      }
    }
  }, []);

  useEffect(() => {
    if (!isFirebaseConfigured) {
      setStatus('unconfigured');
      return;
    }
    const services = getFirebaseServices();
    if (!services) {
      setStatus('unconfigured');
      return;
    }
    const unsub = onAuthStateChanged(services.auth, (user) => {
      void validateAndLoadSession(user);
    });
    return () => unsub();
  }, [validateAndLoadSession]);

  const signInWithGoogle = useCallback(async () => {
    const services = getFirebaseServices();
    if (!services) {
      setError('Firebase no está configurado todavía.');
      return;
    }
    setError(null);
    try {
      await signInWithPopup(services.auth, services.googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo iniciar sesión con Google.';
      if (!msg.includes('popup-closed-by-user')) {
        setError(msg);
      }
    }
  }, []);

  const logout = useCallback(async () => {
    const services = getFirebaseServices();
    invalidateCache();
    if (services) {
      await signOut(services.auth);
    }
    setUserDoc(null);
    setRoleDoc(null);
    setStatus('signed_out');
  }, []);

  const refreshCompanyConfig = useCallback(async () => {
    const services = getFirebaseServices();
    if (!services) return;
    const snap = await getDoc(doc(services.db, 'system_config', 'company'));
    trackRead(1);
    if (snap.exists()) {
      setCompanyConfig(normalizeCompanyConfig(snap.data() as Record<string, unknown>));
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        status,
        firebaseUser,
        email,
        userDoc,
        roleDoc,
        companyConfig,
        deniedReason,
        error,
        isRootAdmin,
        signInWithGoogle,
        logout,
        refreshCompanyConfig,
        setCompanyConfigLocal: setCompanyConfig,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth debe usarse dentro de AuthProvider');
  return ctx;
}
