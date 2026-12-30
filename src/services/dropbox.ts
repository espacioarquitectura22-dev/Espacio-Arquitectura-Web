import { sanitizeFolderSegment } from './csvUtils';
import type { DropboxAttachment } from '@/src/types/ea';

export const DROPBOX_ROOT = '/Espacio Arquitectura App';

export const DROPBOX_PROJECT_SUBFOLDERS = [
  '01_Requisiciones',
  '02_Compras_y_Comprobantes',
  '03_Avances_y_Fotos',
  '04_Estimaciones_y_Facturas',
  '05_Planos_y_Documentos',
] as const;

export const DROPBOX_DOCUMENT_MAP: Record<string, string> = {
  PLANOS: '05_Planos_y_Documentos',
  CONTRATOS: '05_Planos_y_Documentos',
  PRESUPUESTOS: '05_Planos_y_Documentos',
  FACTURAS: '04_Estimaciones_y_Facturas',
  COMPROBANTES: '02_Compras_y_Comprobantes',
  REPORTES: '03_Avances_y_Fotos',
  FOTOGRAFIAS: '03_Avances_y_Fotos',
  ESTIMACIONES: '04_Estimaciones_y_Facturas',
  ADMINISTRACION: '05_Planos_y_Documentos',
};

const TOKEN_STORAGE_KEY = 'ea-dropbox-token';
const REFRESH_TOKEN_STORAGE_KEY = 'ea-dropbox-refresh-token';
const EXPIRES_STORAGE_KEY = 'ea-dropbox-expires';
const PKCE_VERIFIER_KEY = 'ea-dropbox-pkce-verifier';
const PKCE_STATE_KEY = 'ea-dropbox-pkce-state';
const TOKEN_REFRESH_SKEW_MS = 60_000;

type StatusListener = (connected: boolean) => void;

const statusListeners = new Set<StatusListener>();
let storageListenerAttached = false;
let refreshInFlight: Promise<string> | null = null;

function notifyDropboxStatus(): void {
  const connected = isDropboxConnected();
  for (const cb of statusListeners) {
    try {
      cb(connected);
    } catch {
      // Ignorar errores en listeners individuales
    }
  }
}

function ensureStorageListener(): void {
  if (storageListenerAttached || typeof window === 'undefined') return;
  storageListenerAttached = true;
  window.addEventListener('storage', (event) => {
    if (
      event.key === TOKEN_STORAGE_KEY ||
      event.key === REFRESH_TOKEN_STORAGE_KEY ||
      event.key === EXPIRES_STORAGE_KEY ||
      event.key === null
    ) {
      notifyDropboxStatus();
    }
  });
}

export function getDropboxAppKey(): string {
  const key = import.meta.env.VITE_DROPBOX_APP_KEY || '';
  return key.startsWith('YOUR_') ? '' : key;
}

export function getDropboxRedirectUri(): string {
  const base = import.meta.env.BASE_URL || '/';
  return `${window.location.origin}${base}auth-callback.html`;
}

export function getDropboxRefreshToken(): string | null {
  try {
    return localStorage.getItem(REFRESH_TOKEN_STORAGE_KEY) || null;
  } catch {
    return null;
  }
}

function getFreshAccessToken(): string | null {
  try {
    const token = localStorage.getItem(TOKEN_STORAGE_KEY);
    if (!token) return null;
    const expires = Number(localStorage.getItem(EXPIRES_STORAGE_KEY) || '0');
    if (expires && Date.now() >= expires - TOKEN_REFRESH_SKEW_MS) {
      return null;
    }
    return token;
  } catch {
    return null;
  }
}

export function isDropboxConnected(): boolean {
  return Boolean(getDropboxRefreshToken() || getFreshAccessToken());
}

export function subscribeDropboxStatus(listener: StatusListener): () => void {
  ensureStorageListener();
  statusListeners.add(listener);
  listener(isDropboxConnected());
  return () => {
    statusListeners.delete(listener);
  };
}

export function getDropboxToken(): string | null {
  return getFreshAccessToken();
}

export function setDropboxToken(
  token: string,
  expiresInSeconds = 14400,
  refreshToken?: string,
): void {
  localStorage.setItem(TOKEN_STORAGE_KEY, token);
  localStorage.setItem(EXPIRES_STORAGE_KEY, String(Date.now() + expiresInSeconds * 1000));
  if (refreshToken) {
    localStorage.setItem(REFRESH_TOKEN_STORAGE_KEY, refreshToken);
  }
  notifyDropboxStatus();
}

export function clearDropboxToken(): void {
  localStorage.removeItem(TOKEN_STORAGE_KEY);
  localStorage.removeItem(EXPIRES_STORAGE_KEY);
  localStorage.removeItem(REFRESH_TOKEN_STORAGE_KEY);
  notifyDropboxStatus();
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

export async function refreshDropboxAccessToken(): Promise<string> {
  if (refreshInFlight) return refreshInFlight;

  const refreshToken = getDropboxRefreshToken();
  const appKey = getDropboxAppKey();
  if (!refreshToken) {
    throw new Error('Dropbox no está conectado o falta el refresh_token. Vuelve a conectar tu cuenta.');
  }
  if (!appKey) {
    throw new Error('Configura VITE_DROPBOX_APP_KEY en el entorno para renovar la sesión de Dropbox.');
  }

  refreshInFlight = (async () => {
    const resp = await fetch('https://api.dropboxapi.com/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: appKey,
      }),
    });

    const data = (await resp.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
      refresh_token?: string;
      error?: string;
      error_description?: string;
    };

    if (!resp.ok || !data.access_token) {
      if (data.error === 'invalid_grant' || data.error === 'invalid_refresh_token') {
        clearDropboxToken();
      }
      throw new Error(
        data.error_description || data.error || 'No se pudo renovar el token de Dropbox.',
      );
    }

    setDropboxToken(data.access_token, data.expires_in || 14400, data.refresh_token);
    return data.access_token;
  })().finally(() => {
    refreshInFlight = null;
  });

  return refreshInFlight;
}

export async function ensureValidDropboxToken(forceRefresh = false): Promise<string> {
  if (!forceRefresh) {
    const fresh = getFreshAccessToken();
    if (fresh) return fresh;
  }
  if (getDropboxRefreshToken()) {
    return refreshDropboxAccessToken();
  }
  throw new Error('Conecta tu cuenta de Dropbox antes de continuar.');
}

async function dropboxFetchWithAuth(url: string, init: RequestInit): Promise<Response> {
  let token = await ensureValidDropboxToken(false);

  const runFetch = (bearer: string) => {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${bearer}`);
    return fetch(url, { ...init, headers });
  };

  let resp = await runFetch(token);

  if (resp.status === 401 && getDropboxRefreshToken()) {
    const errText = await resp.clone().text().catch(() => '');
    if (errText.includes('expired_access_token') || errText.includes('invalid_access_token') || !errText) {
      token = await ensureValidDropboxToken(true);
      resp = await runFetch(token);
    }
  }

  return resp;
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
    token_access_type: 'offline',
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
            refresh_token?: string;
            expires_in?: number;
            error_description?: string;
            error?: string;
          };
          if (!resp.ok || !data.access_token) {
            throw new Error(data.error_description || data.error || 'No se pudo obtener el token de Dropbox.');
          }
          setDropboxToken(data.access_token, data.expires_in || 14400, data.refresh_token);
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
  const resp = await dropboxFetchWithAuth('https://api.dropboxapi.com/2/files/create_folder_v2', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: folderPath, autorename: false }),
  });
  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    if (text.includes('conflict/folder') || text.includes('conflict')) return;
    throw new Error(`No se pudo crear carpeta en Dropbox (${resp.status}): ${text.slice(0, 140)}`);
  }
}

export async function dropboxUploadAndShare(
  dropboxPath: string,
  content: Blob | File | string,
  mode: 'overwrite' | 'add' = 'overwrite',
  skipShareLink = false,
): Promise<{ path: string; url: string }> {
  const body =
    typeof content === 'string'
      ? new Blob([content], { type: 'text/plain;charset=utf-8' })
      : content;

  const uploadResp = await dropboxFetchWithAuth('https://content.dropboxapi.com/2/files/upload', {
    method: 'POST',
    headers: {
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
    const errText = await uploadResp.text().catch(() => '');
    throw new Error(`Error al subir a Dropbox (${uploadResp.status}): ${errText.slice(0, 140)}`);
  }

  const uploaded = (await uploadResp.json()) as { path_display?: string; path_lower?: string };
  const finalPath = uploaded.path_display || dropboxPath;

  if (skipShareLink) {
    return { path: finalPath, url: '' };
  }

  let shareUrl = '';
  const shareResp = await dropboxFetchWithAuth(
    'https://api.dropboxapi.com/2/sharing/create_shared_link_with_settings',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: finalPath }),
    },
  );

  if (shareResp.ok) {
    const shareData = (await shareResp.json()) as { url?: string };
    shareUrl = shareData.url || '';
  } else {
    const listResp = await dropboxFetchWithAuth(
      'https://api.dropboxapi.com/2/sharing/list_shared_links',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: finalPath, direct_only: true }),
      },
    );
    if (listResp.ok) {
      const listData = (await listResp.json()) as { links?: { url: string }[] };
      shareUrl = listData.links?.[0]?.url || '';
    }
  }

  return { path: finalPath, url: shareUrl };
}

export function sanitizeDropboxFileName(name: string): string {
  const dotIdx = name.lastIndexOf('.');
  const rawBase = dotIdx > 0 ? name.slice(0, dotIdx) : name;
  const rawExt = dotIdx > 0 ? name.slice(dotIdx).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 12) : '';
  const safeBase = sanitizeFolderSegment(rawBase, 60) || 'archivo';
  return `${safeBase}${rawExt}`;
}

export async function uploadDropboxAttachment(
  folderPath: string,
  file: File,
  uploadedByEmail: string,
  prefix?: string,
): Promise<DropboxAttachment> {
  const cleanFolder = folderPath.replace(/\/+$/, '');
  const cleanName = sanitizeDropboxFileName(file.name);
  const tag = prefix ? `${sanitizeFolderSegment(prefix, 20)}_` : `${Date.now()}_`;
  const targetPath = `${cleanFolder}/${tag}${cleanName}`;

  await dropboxEnsureFolder(cleanFolder);
  const up = await dropboxUploadAndShare(targetPath, file, 'add');

  return {
    name: file.name,
    dropboxPath: up.path,
    ...(up.url ? { dropboxUrl: up.url } : {}),
    uploadedAt: new Date().toISOString(),
    uploadedByEmail: uploadedByEmail.toLowerCase(),
  };
}

export function buildProjectFolderPath(code: string, name: string, subfolder?: string): string {
  const safeCode = sanitizeFolderSegment(code || 'OBRA', 16) || 'OBRA';
  const safeName = sanitizeFolderSegment(name || 'PROYECTO', 36) || 'PROYECTO';
  const base = `${DROPBOX_ROOT}/01_Obras/${safeCode}_${safeName}`;
  const full = subfolder ? `${base}/${subfolder}` : base;
  return full.slice(0, 120);
}

export async function ensureProjectFolders(code: string, name: string): Promise<string> {
  const basePath = buildProjectFolderPath(code, name);
  await dropboxEnsureFolder(`${DROPBOX_ROOT}/01_Obras`);
  await dropboxEnsureFolder(basePath);
  for (const sub of DROPBOX_PROJECT_SUBFOLDERS) {
    await dropboxEnsureFolder(`${basePath}/${sub}`);
  }
  return basePath;
}

export function buildSafeMonthFolder(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function buildTimestampFolder(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${d}_${hh}${mm}`;
}

export function buildEntityFolderPath(
  rootSubfolder: '03_Clientes' | '04_Proveedores' | '05_Personal_y_Nomina/Altas_IMSS_Expedientes',
  entityName: string,
): string {
  const safeName = sanitizeFolderSegment(entityName || 'Sin_Nombre', 40) || 'Sin_Nombre';
  return `${DROPBOX_ROOT}/${rootSubfolder}/${safeName}`;
}

export async function initializeDropboxTree(): Promise<number> {
  const folders = [
    DROPBOX_ROOT,
    `${DROPBOX_ROOT}/01_Obras`,
    `${DROPBOX_ROOT}/02_Compras_y_Facturas`,
    `${DROPBOX_ROOT}/02_Compras_y_Facturas/Cuentas_por_Pagar`,
    `${DROPBOX_ROOT}/03_Clientes`,
    `${DROPBOX_ROOT}/04_Proveedores`,
    `${DROPBOX_ROOT}/05_Personal_y_Nomina`,
    `${DROPBOX_ROOT}/05_Personal_y_Nomina/Altas_IMSS_Expedientes`,
    `${DROPBOX_ROOT}/05_Personal_y_Nomina/Nominas_y_Descuentos`,
    `${DROPBOX_ROOT}/05_Personal_y_Nomina/Prestamos_Transferencias`,
    `${DROPBOX_ROOT}/06_Reportes_y_Exportaciones`,
    `${DROPBOX_ROOT}/06_Reportes_y_Exportaciones/Respaldos`,
    `${DROPBOX_ROOT}/07_Oficina_General`,
  ];
  for (const f of folders) {
    await dropboxEnsureFolder(f);
  }
  return folders.length;
}
