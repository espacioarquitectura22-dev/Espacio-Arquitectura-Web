import { sanitizeFolderSegment } from './csvUtils';

export const DROPBOX_ROOT = '/Espacio Arquitectura App';

export const DROPBOX_PROJECT_SUBFOLDERS = [
  '01_Planos',
  '02_Contratos',
  '03_Presupuestos',
  '04_Facturas_Comprobantes',
  '05_Reportes_Avances',
  '06_Galeria',
  '07_Estimaciones',
  '08_Administracion',
] as const;

export const DROPBOX_DOCUMENT_MAP: Record<string, string> = {
  PLANOS: '01_Planos',
  CONTRATOS: '02_Contratos',
  PRESUPUESTOS: '03_Presupuestos',
  FACTURAS: '04_Facturas_Comprobantes',
  COMPROBANTES: '04_Facturas_Comprobantes',
  REPORTES: '05_Reportes_Avances',
  FOTOGRAFIAS: '06_Galeria',
  ESTIMACIONES: '07_Estimaciones',
  ADMINISTRACION: '08_Administracion',
};

const TOKEN_STORAGE_KEY = 'ea-dropbox-token';
const EXPIRES_STORAGE_KEY = 'ea-dropbox-expires';
const PKCE_VERIFIER_KEY = 'ea-dropbox-pkce-verifier';
const PKCE_STATE_KEY = 'ea-dropbox-pkce-state';

export function getDropboxAppKey(): string {
  const key = import.meta.env.VITE_DROPBOX_APP_KEY || '';
  return key.startsWith('YOUR_') ? '' : key;
}

export function getDropboxRedirectUri(): string {
  const base = import.meta.env.BASE_URL || '/';
  return `${window.location.origin}${base}auth-callback.html`;
}

export function getDropboxToken(): string | null {
  try {
    const token = localStorage.getItem(TOKEN_STORAGE_KEY);
    const expires = Number(localStorage.getItem(EXPIRES_STORAGE_KEY) || '0');
    if (!token) return null;
    if (expires && Date.now() > expires) {
      clearDropboxToken();
      return null;
    }
    return token;
  } catch {
    return null;
  }
}

export function setDropboxToken(token: string, expiresInSeconds = 14400): void {
  localStorage.setItem(TOKEN_STORAGE_KEY, token);
  localStorage.setItem(EXPIRES_STORAGE_KEY, String(Date.now() + expiresInSeconds * 1000));
}

export function clearDropboxToken(): void {
  localStorage.removeItem(TOKEN_STORAGE_KEY);
  localStorage.removeItem(EXPIRES_STORAGE_KEY);
}

function base64UrlEncode(bytes: Uint8Array): string {
  let str = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    str += String.fromCharCode(bytes[i]);
  }
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function generatePkcePair(): Promise<{ verifier: string; challenge: string; state: string }> {
  const verifierBytes = crypto.getRandomValues(new Uint8Array(48));
  const verifier = base64UrlEncode(verifierBytes);
  const state = base64UrlEncode(crypto.getRandomValues(new Uint8Array(24)));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const challenge = base64UrlEncode(new Uint8Array(digest));
  return { verifier, challenge, state };
}

export async function startDropboxPkcePopup(): Promise<string> {
  const appKey = getDropboxAppKey();
  if (!appKey) {
    throw new Error('Configura VITE_DROPBOX_APP_KEY en el entorno para conectar con Dropbox.');
  }

  const { verifier, challenge, state } = await generatePkcePair();
  sessionStorage.setItem(PKCE_VERIFIER_KEY, verifier);
  sessionStorage.setItem(PKCE_STATE_KEY, state);

  const redirectUri = getDropboxRedirectUri();
  const params = new URLSearchParams({
    client_id: appKey,
    response_type: 'code',
    redirect_uri: redirectUri,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    token_access_type: 'online',
    state,
  });

  const url = `https://www.dropbox.com/oauth2/authorize?${params.toString()}`;
  const popup = window.open(url, 'ea_dropbox_oauth', 'width=600,height=720');
  if (!popup) {
    throw new Error('El navegador bloqueó la ventana emergente de Dropbox. Permite ventanas emergentes e intenta de nuevo.');
  }

  return new Promise<string>((resolve, reject) => {
    let settled = false;
    const poll = window.setInterval(() => {
      if (popup.closed && !settled) {
        cleanup();
        reject(new Error('La ventana de autorización de Dropbox se cerró antes de completar.'));
      }
    }, 500);

    const onMessage = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.source !== popup) return;

      if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        cleanup();
        reject(new Error(event.data.error || 'Error de autorización en Dropbox.'));
        return;
      }

      if (event.data?.type === 'OAUTH_PKCE_CODE') {
        const expectedState = sessionStorage.getItem(PKCE_STATE_KEY);
        const savedVerifier = sessionStorage.getItem(PKCE_VERIFIER_KEY);
        sessionStorage.removeItem(PKCE_STATE_KEY);
        sessionStorage.removeItem(PKCE_VERIFIER_KEY);

        if (!expectedState || event.data.state !== expectedState || !savedVerifier) {
          cleanup();
          reject(new Error('Validación CSRF de Dropbox inválida. Intenta nuevamente.'));
          return;
        }

        try {
          const resp = await fetch('https://api.dropboxapi.com/oauth2/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
              code: String(event.data.code),
              grant_type: 'authorization_code',
              client_id: appKey,
              redirect_uri: redirectUri,
              code_verifier: savedVerifier,
            }),
          });
          const data = (await resp.json()) as {
            access_token?: string;
            expires_in?: number;
            error_description?: string;
            error?: string;
          };
          if (!resp.ok || !data.access_token) {
            throw new Error(data.error_description || data.error || 'No se pudo obtener el token de Dropbox.');
          }
          setDropboxToken(data.access_token, data.expires_in || 14400);
          cleanup();
          resolve(data.access_token);
        } catch (err) {
          cleanup();
          reject(err instanceof Error ? err : new Error('Fallo al intercambiar código PKCE.'));
        }
      }
    };

    const cleanup = () => {
      settled = true;
      window.clearInterval(poll);
      window.removeEventListener('message', onMessage);
    };

    window.addEventListener('message', onMessage);
  });
}

export async function dropboxEnsureFolder(folderPath: string): Promise<void> {
  const token = getDropboxToken();
  if (!token) throw new Error('Dropbox no está conectado.');
  const resp = await fetch('https://api.dropboxapi.com/2/files/create_folder_v2', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ path: folderPath, autorename: false }),
  });
  if (!resp.ok) {
    const text = await resp.text();
    if (text.includes('conflict/folder')) return; // Ya existe
  }
}

export async function dropboxUploadAndShare(
  dropboxPath: string,
  content: Blob | File | string,
  mode: 'overwrite' | 'add' = 'overwrite',
): Promise<{ path: string; url: string }> {
  const token = getDropboxToken();
  if (!token) throw new Error('Conecta tu cuenta de Dropbox antes de subir archivos.');

  const body =
    typeof content === 'string'
      ? new Blob([content], { type: 'text/plain;charset=utf-8' })
      : content;

  const uploadResp = await fetch('https://content.dropboxapi.com/2/files/upload', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Dropbox-API-Arg': JSON.stringify({
        path: dropboxPath,
        mode,
        autorename: mode === 'add',
        mute: false,
      }),
      'Content-Type': 'application/octet-stream',
    },
    body,
  });

  if (!uploadResp.ok) {
    const errText = await uploadResp.text();
    throw new Error(`Error al subir a Dropbox (${uploadResp.status}): ${errText.slice(0, 140)}`);
  }

  const uploaded = (await uploadResp.json()) as { path_display?: string; path_lower?: string };
  const finalPath = uploaded.path_display || dropboxPath;

  // Intentar crear enlace compartido; si ya existe, recuperarlo
  let shareUrl = '';
  const shareResp = await fetch(
    'https://api.dropboxapi.com/2/sharing/create_shared_link_with_settings',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ path: finalPath }),
    },
  );

  if (shareResp.ok) {
    const shareData = (await shareResp.json()) as { url?: string };
    shareUrl = shareData.url || '';
  } else {
    const listResp = await fetch('https://api.dropboxapi.com/2/sharing/list_shared_links', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ path: finalPath, direct_only: true }),
    });
    if (listResp.ok) {
      const listData = (await listResp.json()) as { links?: { url: string }[] };
      shareUrl = listData.links?.[0]?.url || '';
    }
  }

  return { path: finalPath, url: shareUrl };
}

export async function initializeDropboxTree(): Promise<number> {
  const folders = [
    DROPBOX_ROOT,
    `${DROPBOX_ROOT}/01_Obras`,
    `${DROPBOX_ROOT}/02_Compras_y_Facturas`,
    `${DROPBOX_ROOT}/03_Clientes`,
    `${DROPBOX_ROOT}/04_Proveedores`,
    `${DROPBOX_ROOT}/05_Personal_y_Nomina`,
    `${DROPBOX_ROOT}/05_Personal_y_Nomina/Altas_IMSS_Expedientes`,
    `${DROPBOX_ROOT}/05_Personal_y_Nomina/Nominas_y_Descuentos`,
    `${DROPBOX_ROOT}/05_Personal_y_Nomina/Prestamos_Transferencias`,
    `${DROPBOX_ROOT}/06_Reportes_y_Exportaciones`,
    `${DROPBOX_ROOT}/07_Oficina_General`,
  ];
  for (const f of folders) {
    await dropboxEnsureFolder(f);
  }
  return folders.length;
}

export function buildProjectFolderPath(code: string, name: string, subfolder?: string): string {
  const safeCode = sanitizeFolderSegment(code || 'OBRA', 16);
  const safeName = sanitizeFolderSegment(name || 'PROYECTO', 36);
  const base = `${DROPBOX_ROOT}/01_Obras/${safeCode}_${safeName}`;
  const full = subfolder ? `${base}/${subfolder}` : base;
  return full.slice(0, 120);
}
