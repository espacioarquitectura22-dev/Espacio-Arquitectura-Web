import { useState } from 'react';
import { Moon, Sun, ShieldAlert, LogOut } from 'lucide-react';
import { useAuth } from '@/src/context/AuthContext';
import { useTheme } from '@/src/context/ThemeContext';
import { DATABASE_ID } from '@/src/services/firebase';
import { BrandFullLogoDark, BrandLockup } from '@/src/components/ui/BrandMark';

export function LoginScreen() {
  const { status, error, deniedReason, email, signInWithGoogle, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [signingIn, setSigningIn] = useState(false);

  const handleLogin = async () => {
    setSigningIn(true);
    try {
      await signInWithGoogle();
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen grid lg:grid-cols-12 bg-[#F2F2F2] dark:bg-[#141414] text-[#1A1A1A] dark:text-[#F2F2F2]">
      {/* Columna izquierda: Identidad oficial sobre negro carbón #1A1A1A */}
      <div className="hidden lg:flex lg:col-span-6 flex-col justify-between bg-[#1A1A1A] p-12 xl:p-16 relative overflow-hidden">
        {/* Retícula arquitectónica ultra-sutil */}
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none opacity-[0.04]"
          style={{
            backgroundImage:
              'linear-gradient(to right, #FFFFFF 1px, transparent 1px), linear-gradient(to bottom, #FFFFFF 1px, transparent 1px)',
            backgroundSize: '48px 48px',
          }}
        />

        <div className="relative z-10 text-[11px] font-mono tracking-[0.18em] uppercase text-[#9A9A9A]">
          Portal Interno · Dirección &amp; Obra
        </div>

        <div className="relative z-10 flex flex-col items-center justify-center my-auto py-8">
          <BrandFullLogoDark className="w-full max-w-[360px]" />
        </div>

        <div className="relative z-10 border-t border-[#2E2E2E] pt-5 flex items-end justify-between gap-6">
          <p className="text-xs text-[#A8A8A8] max-w-sm leading-relaxed">
            Control integral de obras, requisiciones, compras, personal, nómina e inventario con
            arquitectura gratuita Firebase Spark y respaldo documental en Dropbox.
          </p>
          <span className="font-mono text-[11px] text-[#7A7A7A] whitespace-nowrap">
            EA v2.0.0
          </span>
        </div>
      </div>

      {/* Columna derecha: Acceso y configuración */}
      <div className="lg:col-span-6 flex flex-col justify-between p-6 sm:p-12 lg:p-16">
        <div className="flex items-center justify-between">
          <BrandLockup />
          <button
            type="button"
            onClick={toggleTheme}
            className="ea-btn-secondary !px-2.5 !py-2"
            aria-label="Cambiar tema claro u oscuro"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>

        <div className="my-12 max-w-md w-full mx-auto">
          {status === 'loading' && (
            <div className="space-y-3">
              <p className="font-mono text-[11px] tracking-[0.14em] uppercase text-[#7A7A7A]">
                Validando sesión
              </p>
              <h1 className="font-display text-4xl font-medium tracking-tight">
                Comprobando credenciales…
              </h1>
              <p className="text-xs text-[#666666] dark:text-[#A3A3A3]">
                Verificando autorización administrativa contra Firestore.
              </p>
            </div>
          )}

          {status === 'unconfigured' && (
            <div className="space-y-5">
              <p className="font-mono text-[11px] tracking-[0.14em] uppercase text-[#7A7A7A]">
                Configuración inicial requerida
              </p>
              <h1 className="font-display text-4xl font-medium leading-tight tracking-tight text-balance">
                Conecta tu proyecto Firebase Web
              </h1>
              <p className="text-sm text-[#5A5A5A] dark:text-[#A3A3A3] leading-relaxed">
                Define las siguientes variables de entorno en <span className="font-mono">Settings → Secrets</span> o <span className="font-mono">.env</span> para habilitar el acceso directo a Firestore:
              </p>
              <div className="ea-card p-4 font-mono text-[11px] space-y-1.5 text-[#1A1A1A] dark:text-[#EAEAEA] overflow-x-auto">
                <div>VITE_FIREBASE_API_KEY</div>
                <div>VITE_FIREBASE_AUTH_DOMAIN=espacio-arquitectura-2.firebaseapp.com</div>
                <div>VITE_FIREBASE_PROJECT_ID=espacio-arquitectura-2</div>
                <div>VITE_FIREBASE_APP_ID</div>
                <div>VITE_FIREBASE_DATABASE_ID={DATABASE_ID}</div>
                <div className="pt-2 border-t border-[#EAEAEA] dark:border-[#2E2E2E] text-[#666666] dark:text-[#A3A3A3]">
                  VITE_DROPBOX_APP_KEY (opcional para Dropbox PKCE)
                </div>
              </div>
              <p className="text-xs text-[#666666] dark:text-[#A3A3A3] leading-relaxed">
                Esta aplicación nunca incluye datos falsos ni sobrescribe tus reglas de seguridad
                desplegadas en Firestore.
              </p>
            </div>
          )}

          {status === 'signed_out' && (
            <div className="space-y-6">
              <div>
                <p className="font-mono text-[11px] tracking-[0.16em] uppercase text-[#7A7A7A] mb-2">
                  Acceso administrativo
                </p>
                <h1 className="font-display text-4xl sm:text-5xl font-medium leading-tight tracking-tight lowercase text-balance">
                  panel administrativo
                </h1>
                <p className="text-sm text-[#5A5A5A] dark:text-[#A3A3A3] mt-3 leading-relaxed">
                  Exclusivo para Dirección General y cuentas con permiso administrativo vigente.
                </p>
              </div>

              {error && (
                <div className="border border-[#A8544E]/60 bg-[#A8544E]/10 px-4 py-3 text-xs text-[#8F3F3A] dark:text-[#DA8C86]">
                  {error}
                </div>
              )}

              <button
                type="button"
                onClick={handleLogin}
                disabled={signingIn}
                className="w-full ea-btn-primary !py-3 !text-sm"
              >
                {signingIn ? 'Abriendo Google…' : 'Iniciar sesión con Google'}
              </button>

              <p className="text-[11px] text-[#7A7A7A] dark:text-[#8A8A8A] leading-relaxed">
                Al ingresar, el panel carga únicamente tu sesión, tu rol y los parámetros de la
                empresa para proteger la cuota gratuita de Firebase Spark.
              </p>
            </div>
          )}

          {status === 'denied' && (
            <div className="space-y-5">
              <div className="inline-flex items-center gap-2 text-[#A8544E] text-xs font-semibold">
                <ShieldAlert className="w-4 h-4" />
                <span>Acceso restringido</span>
              </div>
              <h1 className="font-display text-4xl font-medium leading-tight tracking-tight">
                Cuenta sin autorización
              </h1>
              <p className="text-sm text-[#5A5A5A] dark:text-[#A3A3A3] leading-relaxed">
                Iniciaste sesión como <span className="font-mono text-[#1A1A1A] dark:text-[#F2F2F2]">{email}</span>.
              </p>
              <div className="ea-card p-4 text-xs leading-relaxed text-[#5A5A5A] dark:text-[#A3A3A3]">
                {deniedReason}
              </div>
              <button type="button" onClick={logout} className="ea-btn-secondary">
                <LogOut className="w-3.5 h-3.5" />
                <span>Cerrar sesión e intentar con otra cuenta</span>
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#7A7A7A] dark:text-[#8A8A8A] border-t border-[#DCDCDC] dark:border-[#2E2E2E] pt-4">
          <span className="lowercase font-display font-medium tracking-tight">
            espacio arquitectura
          </span>
          <span className="font-mono">Spark · Cifrado E2E</span>
        </div>
      </div>
    </div>
  );
}
