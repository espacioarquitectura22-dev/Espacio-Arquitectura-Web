import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, type Auth } from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore';
import { DATABASE_ID_DEFAULT } from '@/src/types/ea';

export const FIREBASE_CONFIG = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || '',
  authDomain:
    import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || 'espacio-arquitectura-2.firebaseapp.com',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || 'espacio-arquitectura-2',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '',
};

export const DATABASE_ID: string =
  import.meta.env.VITE_FIREBASE_DATABASE_ID || DATABASE_ID_DEFAULT;

export const isFirebaseConfigured = Boolean(
  FIREBASE_CONFIG.apiKey &&
    FIREBASE_CONFIG.appId &&
    !FIREBASE_CONFIG.apiKey.startsWith('YOUR_') &&
    !FIREBASE_CONFIG.appId.startsWith('YOUR_'),
);

let appInstance: FirebaseApp | null = null;
let authInstance: Auth | null = null;
let dbInstance: Firestore | null = null;

export function getFirebaseServices(): {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
  googleProvider: GoogleAuthProvider;
} | null {
  if (!isFirebaseConfigured) return null;

  if (!appInstance) {
    appInstance = getApps().length ? getApps()[0] : initializeApp(FIREBASE_CONFIG);
  }
  if (!authInstance) {
    authInstance = getAuth(appInstance);
  }
  if (!dbInstance) {
    const useNamedDb = Boolean(DATABASE_ID && DATABASE_ID !== '(default)');
    try {
      const settings = {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      };
      dbInstance = useNamedDb
        ? initializeFirestore(appInstance, settings, DATABASE_ID)
        : initializeFirestore(appInstance, settings);
    } catch {
      dbInstance = useNamedDb
        ? getFirestore(appInstance, DATABASE_ID)
        : getFirestore(appInstance);
    }
  }

  const googleProvider = new GoogleAuthProvider();
  googleProvider.setCustomParameters({ prompt: 'select_account' });

  return { app: appInstance, auth: authInstance, db: dbInstance, googleProvider };
}

export function getDb(): Firestore {
  const services = getFirebaseServices();
  if (!services) {
    throw new Error('Firebase no está configurado. Define las variables VITE_FIREBASE_* en el entorno.');
  }
  return services.db;
}

export function getFirebaseAuth(): Auth {
  const services = getFirebaseServices();
  if (!services) {
    throw new Error('Firebase Auth no está configurado.');
  }
  return services.auth;
}
