import { useCallback, useEffect, useState } from 'react';
import { collection, doc, getDocs, query, serverTimestamp, setDoc, where } from 'firebase/firestore';
import { Cloud, DatabaseBackup, FolderCheck, FolderPlus, LogOut, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/src/context/AuthContext';
import { useToast } from '@/src/context/ToastContext';
import { getDb } from '@/src/services/firebase';
import {
  clearDropboxToken,
  DROPBOX_ROOT,
  ensureProjectFolders,
  getDropboxAppKey,
  getDropboxRedirectUri,
  initializeDropboxTree,
  isDropboxConnected,
  startDropboxPkcePopup,
  subscribeDropboxStatus,
} from '@/src/services/dropbox';
import { getLastBackupMetadata, runFullDropboxBackup } from '@/src/services/dropboxBackup';
import { extractFirestoreError, formatTimestamp } from '@/src/services/firestoreHelpers';
import { trackRead, trackWrite } from '@/src/services/quotaTracker';
import { invalidateCache } from '@/src/services/firestoreCache';
import { ModuleHeader, StatusText } from '@/src/components/ui/Primitives';
import type { BackupMetadataDoc, ProjectDoc } from '@/src/types/ea';

export function DropboxModule() {
  const { email, userDoc } = useAuth();
  const { toast } = useToast();
  const [connected, setConnected] = useState<boolean>(() => isDropboxConnected());
  const [connecting, setConnecting] = useState(false);
  const [creatingTree, setCreatingTree] = useState(false);
  const [syncingProjects, setSyncingProjects] = useState(false);
  const [projectProgress, setProjectProgress] = useState('');
  const [backingUp, setBackingUp] = useState(false);
  const [backupProgress, setBackupProgress] = useState('');
  const [lastBackup, setLastBackup] = useState<BackupMetadataDoc | null>(null);

  const appKey = getDropboxAppKey();
  const redirectUri = getDropboxRedirectUri();

  useEffect(() => {
    return subscribeDropboxStatus(setConnected);
  }, []);

  const loadBackupMeta = useCallback(async () => {
    try {
      const meta = await getLastBackupMetadata();
      setLastBackup(meta);
    } catch {
      // Silencioso si aún no existe respaldo
    }
  }, []);

  useEffect(() => {
    void loadBackupMeta();
  }, [loadBackupMeta]);

  const handleConnect = async () => {
    setConnecting(true);
    try {
      await startDropboxPkcePopup();
      setConnected(isDropboxConnected());
      toast('Dropbox conectado con renovación automática (sin caducidad).', 'success');
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = () => {
    clearDropboxToken();
    setConnected(false);
    toast('Sesión de Dropbox cerrada en este navegador.', 'info');
  };

  const handleCreateTree = async () => {
    setCreatingTree(true);
    try {
      const count = await initializeDropboxTree();
      toast(`Estructura creada/verificada (${count} carpetas bajo ${DROPBOX_ROOT}).`, 'success');
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    } finally {
      setCreatingTree(false);
    }
  };

  const handleSyncProjectFolders = async () => {
    if (!email) return;
    setSyncingProjects(true);
    setProjectProgress('Leyendo obras en Firestore…');
    try {
      const db = getDb();
      const snap = await getDocs(
        query(collection(db, 'projects'), where('visibleToEmails', 'array-contains', email)),
      );
      trackRead(snap.size);
      const list = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<ProjectDoc, 'id'>),
      }));

      let createdCount = 0;
      for (let i = 0; i < list.length; i++) {
        const proj = list[i];
        setProjectProgress(`Verificando ${proj.code || 'OBRA'} (${i + 1}/${list.length})…`);
        const basePath = await ensureProjectFolders(proj.code, proj.name);
        if (proj.dropboxPath !== basePath) {
          await setDoc(
            doc(db, 'projects', proj.id),
            { dropboxPath: basePath, updatedAt: serverTimestamp() },
            { merge: true },
          );
          trackWrite(1);
        }
        createdCount++;
      }

      invalidateCache('projects:list');
      toast(`Carpetas creadas/verificadas para ${createdCount} obra(s).`, 'success');
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    } finally {
      setSyncingProjects(false);
      setProjectProgress('');
    }
  };

  const handleRunBackup = async () => {
    if (!email) return;
    setBackingUp(true);
    setBackupProgress('Iniciando respaldo completo…');
    try {
      const meta = await runFullDropboxBackup({
        email,
        actorName: userDoc?.fullName,
        trigger: 'manual',
        onProgress: setBackupProgress,
      });
      setLastBackup(meta);
      toast(
        `Respaldo completado: ${meta.totalDocuments} documentos en ${meta.lastBackupPath}.`,
        meta.errors?.length ? 'info' : 'success',
      );
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    } finally {
      setBackingUp(false);
      setBackupProgress('');
    }
  };

  return (
    <div className="space-y-6">
      <ModuleHeader
        title="Almacenamiento Dropbox"
        description="Conexión OAuth2 PKCE offline (refresh_token automático, sin caducidad). Todo archivo pesado y respaldo se guarda bajo /Espacio Arquitectura App."
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 space-y-6">
          <section className="ea-card p-6 space-y-5">
            <div className="flex items-center justify-between gap-4">
              <h2 className="font-display text-2xl font-semibold">Estado de conexión</h2>
              <StatusText
                label={connected ? 'CONECTADO' : 'DESCONECTADO'}
                tone={connected ? 'sage' : 'slate'}
              />
            </div>

            <div className="text-xs text-[#666666] dark:text-[#A3A3A3] space-y-1.5">
              <p>
                App Key (<span className="font-mono">VITE_DROPBOX_APP_KEY</span>):{' '}
                <span className="font-mono text-[#1A1A1A] dark:text-[#F2F2F2]">
                  {appKey ? `${appKey.slice(0, 6)}…` : 'Sin configurar'}
                </span>
              </p>
              <p>
                Redirect URI para registrar en Dropbox App Console:{' '}
                <span className="font-mono text-[#1A1A1A] dark:text-[#E5E5E5] break-all">
                  {redirectUri}
                </span>
              </p>
            </div>

            <div className="flex flex-wrap gap-2.5 pt-2">
              {!connected ? (
                <button
                  type="button"
                  onClick={handleConnect}
                  disabled={connecting || !appKey}
                  className="ea-btn-primary"
                >
                  <Cloud className="w-3.5 h-3.5" />
                  <span>{connecting ? 'Autorizando…' : 'Conectar con Dropbox'}</span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={handleCreateTree}
                    disabled={creatingTree}
                    className="ea-btn-accent"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                    <span>{creatingTree ? 'Creando…' : 'Crear estructura EA'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSyncProjectFolders}
                    disabled={syncingProjects}
                    className="ea-btn-secondary"
                  >
                    <FolderCheck className="w-3.5 h-3.5" />
                    <span>
                      {syncingProjects ? 'Verificando…' : 'Crear/verificar carpetas de obras'}
                    </span>
                  </button>
                  <button type="button" onClick={handleDisconnect} className="ea-btn-danger">
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Desconectar</span>
                  </button>
                </>
              )}
            </div>

            {projectProgress && (
              <p className="font-mono text-[11px] text-[#666666] dark:text-[#A3A3A3]">
                {projectProgress}
              </p>
            )}

            <div className="border-t border-[#E5E5E5] dark:border-[#2A2A2A] pt-4 flex items-start gap-2.5 text-xs text-[#666666] dark:text-[#A3A3A3]">
              <ShieldCheck className="w-4 h-4 text-[#4E7A66] shrink-0 mt-0.5" />
              <p className="leading-relaxed">
                Sesión persistente mediante PKCE con acceso <span className="font-mono">offline</span>{' '}
                (sin client secret). El token de acceso se renueva automáticamente antes de caducar y
                solo se cierra si pulsas <span className="font-semibold">Desconectar</span>.
              </p>
            </div>
          </section>

          <section className="ea-card p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-2xl font-semibold">Respaldo completo de Firestore</h2>
                <p className="text-xs text-[#666666] dark:text-[#A3A3A3] mt-0.5">
                  Exporta todas las colecciones a JSON, CSV (Excel) y resumen.json. También se ejecuta
                  automáticamente cada 24 h en segundo plano para administradores.
                </p>
              </div>
              <button
                type="button"
                onClick={handleRunBackup}
                disabled={!connected || backingUp}
                className="ea-btn-primary"
              >
                <DatabaseBackup className="w-3.5 h-3.5" />
                <span>{backingUp ? 'Respaldando…' : 'Respaldo completo ahora'}</span>
              </button>
            </div>

            {backupProgress && (
              <p className="font-mono text-[11px] text-[#1A1A1A] dark:text-[#E5E5E5]">
                {backupProgress}
              </p>
            )}

            <div className="border-t border-[#E5E5E5] dark:border-[#2A2A2A] pt-3 text-xs space-y-1">
              <p className="font-semibold text-[#1A1A1A] dark:text-[#F2F2F2]">Último respaldo</p>
              {lastBackup ? (
                <div className="text-[#666666] dark:text-[#A3A3A3] space-y-1">
                  <p>
                    Fecha:{' '}
                    <span className="font-mono text-[#1A1A1A] dark:text-[#E5E5E5]">
                      {formatTimestamp(lastBackup.lastBackupAt)}
                    </span>{' '}
                    ({lastBackup.trigger === 'auto' ? 'Automático' : 'Manual'})
                  </p>
                  <p>
                    Documentos:{' '}
                    <span className="font-mono text-[#1A1A1A] dark:text-[#E5E5E5]">
                      {lastBackup.totalDocuments}
                    </span>{' '}
                    · Ejecutado por:{' '}
                    <span className="font-mono">{lastBackup.lastBackupByEmail}</span>
                  </p>
                  <p className="break-all">
                    Ruta:{' '}
                    <span className="font-mono text-[#1A1A1A] dark:text-[#E5E5E5]">
                      {lastBackup.lastBackupPath}
                    </span>
                  </p>
                  {lastBackup.errors && lastBackup.errors.length > 0 && (
                    <p className="text-[#A8544E] dark:text-[#DA8C86]">
                      Avisos ({lastBackup.errors.length}): {lastBackup.errors.join(' · ')}
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-[#7A7A7A] dark:text-[#8A8A8A]">Aún no se ha registrado ningún respaldo.</p>
              )}
            </div>
          </section>
        </div>

        <section className="lg:col-span-5 ea-card p-6 space-y-3">
          <h2 className="font-display text-2xl font-semibold">Estructura en Dropbox</h2>
          <pre className="font-mono text-[11px] leading-relaxed text-[#666666] dark:text-[#A3A3A3] overflow-x-auto bg-[#F7F7F7] dark:bg-[#141414] border border-[#E5E5E5] dark:border-[#2A2A2A] p-4">
{`/Espacio Arquitectura App/
├── 01_Obras/<CLAVE>_<NOMBRE>/
│   ├── 01_Requisiciones/
│   ├── 02_Compras_y_Comprobantes/
│   ├── 03_Avances_y_Fotos/
│   ├── 04_Estimaciones_y_Facturas/
│   └── 05_Planos_y_Documentos/
├── 02_Compras_y_Facturas/
│   └── Cuentas_por_Pagar/<AAAA-MM>/
├── 03_Clientes/<NOMBRE>/
├── 04_Proveedores/<NOMBRE>/
├── 05_Personal_y_Nomina/
│   ├── Altas_IMSS_Expedientes/<NOMBRE>/
│   ├── Nominas_y_Descuentos/<AAAA-MM>/
│   └── Prestamos_Transferencias/<AAAA-MM>/
├── 06_Reportes_y_Exportaciones/
│   └── Respaldos/<AAAA-MM-DD_HHmm>/
└── 07_Oficina_General/`}
          </pre>
        </section>
      </div>
    </div>
  );
}
