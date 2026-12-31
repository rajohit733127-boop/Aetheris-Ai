import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);

export const WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/documents',
  'https://www.googleapis.com/auth/presentations',
];

const googleProvider = new GoogleAuthProvider();
for (const scope of WORKSPACE_SCOPES) {
  googleProvider.addScope(scope);
}
googleProvider.setCustomParameters({ prompt: 'select_account' });

// In-memory only caches (never persisted in localStorage/sessionStorage).
// Cross-reload email sessions use the server-set HttpOnly cookie.
let cachedWorkspaceToken: string | null = null;
let inMemorySessionToken: string | null = null;
let isSigningIn = false;

export const getStoredSessionToken = (): string | null => inMemorySessionToken;

export const setStoredSessionToken = (token: string | null): void => {
  inMemorySessionToken = token && token.startsWith('aeth_') ? token : null;
  // Clean up any legacy token previously saved in localStorage
  try {
    localStorage.removeItem('aetheris-session-token');
  } catch {
    // ignore storage errors
  }
};

export const getWorkspaceAccessToken = (): string | null => cachedWorkspaceToken;

export const clearWorkspaceAccessToken = (): void => {
  cachedWorkspaceToken = null;
};

export const subscribeToAuth = (
  callback: (user: User | null, workspaceToken: string | null) => void,
) => {
  return onAuthStateChanged(auth, (user) => {
    if (!user) {
      cachedWorkspaceToken = null;
      callback(null, null);
      return;
    }
    if (!isSigningIn) {
      callback(user, cachedWorkspaceToken);
    }
  });
};

export const signInWithGoogle = async (): Promise<{
  user: User;
  workspaceToken: string | null;
}> => {
  isSigningIn = true;
  try {
    setStoredSessionToken(null);
    const result = await signInWithPopup(auth, googleProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    cachedWorkspaceToken = credential?.accessToken ?? null;
    return { user: result.user, workspaceToken: cachedWorkspaceToken };
  } finally {
    isSigningIn = false;
  }
};

export const signInWithEmail = async (email: string, password: string) => {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Invalid email or password.');
  }
  if (auth.currentUser) {
    await signOut(auth).catch(() => {});
  }
  cachedWorkspaceToken = null;
  setStoredSessionToken(data.sessionToken || null);
  return data as { user: Record<string, unknown>; settings: Record<string, unknown>; sessionToken?: string };
};

export const signUpWithEmail = async (
  name: string,
  email: string,
  password: string,
) => {
  const res = await fetch('/api/auth/register', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
    body: JSON.stringify({ displayName: name, email, password }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Could not create account.');
  }
  if (auth.currentUser) {
    await signOut(auth).catch(() => {});
  }
  cachedWorkspaceToken = null;
  setStoredSessionToken(data.sessionToken || null);
  return data as { user: Record<string, unknown>; settings: Record<string, unknown>; sessionToken?: string };
};

export const logOutUser = async (): Promise<void> => {
  const headers: Record<string, string> = { 'X-Requested-With': 'fetch' };
  if (inMemorySessionToken) {
    headers.Authorization = `Bearer ${inMemorySessionToken}`;
  }
  await fetch('/api/auth/logout', {
    method: 'POST',
    credentials: 'include',
    headers,
  }).catch(() => {});
  setStoredSessionToken(null);
  cachedWorkspaceToken = null;
  if (auth.currentUser) {
    await signOut(auth).catch(() => {});
  }
};

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  await auth.authStateReady();
  const headers = new Headers(init.headers);
  headers.set('X-Requested-With', 'fetch');
  const user = auth.currentUser;
  if (user) {
    const token = await user.getIdToken();
    headers.set('Authorization', `Bearer ${token}`);
  } else if (inMemorySessionToken) {
    headers.set('Authorization', `Bearer ${inMemorySessionToken}`);
  }
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(input, { ...init, credentials: 'include', headers });
}
