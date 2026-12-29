import { useState } from 'react';
import { Cloud, FolderPlus, LogOut, ShieldCheck } from 'lucide-react';
import { useToast } from '@/src/context/ToastContext';
import {
  clearDropboxToken,
  DROPBOX_ROOT,
  getDropboxAppKey,
  getDropboxRedirectUri,
  getDropboxToken,
  initializeDropboxTree,
  startDropboxPkcePopup,
} from '@/src/services/dropbox';
import { extractFirestoreError } from '@/src/services/firestoreHelpers';
import { ModuleHeader, StatusText } from '@/src/components/ui/Primitives';

export function DropboxModule() {
  const { toast } = useToast();
  const [connected, setConnected] = useState<boolean>(() => Boolean(getDropboxToken()));
  const [connecting, setConnecting] = useState(false);
  const [creatingTree, setCreatingTree] = useState(false);

  const appKey = getDropboxAppKey();
  const redirectUri = getDropboxRedirectUri();

  const handleConnect = async () => {
    setConnecting(true);
    try {
      await startDropboxPkcePopup();
      setConnected(true);
      toast('Dropbox conectado correctamente mediante OAuth2 PKCE.', 'success');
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

  return (
    <div className="space-y-6">
      <ModuleHeader
        title="Almacenamiento Dropbox"
        description="Conexión gratuita OAuth2 PKCE (sin servidor intermedio). Todo archivo pesado, plano, factura y evidencia se guarda bajo /Espacio Arquitectura App."
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-7 ea-card p-6 space-y-5">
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
                <button type="button" onClick={handleDisconnect} className="ea-btn-danger">
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Desconectar</span>
                </button>
              </>
            )}
          </div>

          <div className="border-t border-[#E5E5E5] dark:border-[#2A2A2A] pt-4 flex items-start gap-2.5 text-xs text-[#666666] dark:text-[#A3A3A3]">
            <ShieldCheck className="w-4 h-4 text-[#4E7A66] shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              Conexión directa entre el navegador y la API oficial de Dropbox mediante PKCE sin
              almacenar llaves privadas ni secretos en el código.
            </p>
          </div>
        </section>

        <section className="lg:col-span-5 ea-card p-6 space-y-3">
          <h2 className="font-display text-2xl font-semibold">Estructura en Dropbox</h2>
          <pre className="font-mono text-[11px] leading-relaxed text-[#666666] dark:text-[#A3A3A3] overflow-x-auto bg-[#F7F7F7] dark:bg-[#141414] border border-[#E5E5E5] dark:border-[#2A2A2A] p-4">
{`/Espacio Arquitectura App/
├── 01_Obras/<CODIGO>_<NOMBRE>/
│   ├── 01_Planos/
│   ├── 02_Contratos/
│   ├── 03_Presupuestos/
│   ├── 04_Facturas_Comprobantes/
│   ├── 05_Reportes_Avances/
│   ├── 06_Galeria/
│   ├── 07_Estimaciones/
│   └── 08_Administracion/
├── 02_Compras_y_Facturas/
├── 03_Clientes/
├── 04_Proveedores/
├── 05_Personal_y_Nomina/
│   ├── Altas_IMSS_Expedientes/
│   ├── Nominas_y_Descuentos/
│   └── Prestamos_Transferencias/
├── 06_Reportes_y_Exportaciones/
└── 07_Oficina_General/`}
          </pre>
        </section>
      </div>
    </div>
  );
}
