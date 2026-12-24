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

// In-memory only cache for Google Workspace OAuth access token (never localStorage/sessionStorage)
let cachedWorkspaceToken: string | null = null;
let isSigningIn = false;

// Email/password opaque session token persisted for cross-reload sessions
const SESSION_STORAGE_KEY = 'aetheris-session-token';

export const getStoredSessionToken = (): string | null => {
  try {
    const token = localStorage.getItem(SESSION_STORAGE_KEY);
    return token && token.startsWith('aeth_') ? token : null;
  } catch {
    return null;
  }
};

export const setStoredSessionToken = (token: string | null): void => {
  try {
    if (token) {
      localStorage.setItem(SESSION_STORAGE_KEY, token);
    } else {
      localStorage.removeItem(SESSION_STORAGE_KEY);
    }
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
    // Clear any prior email session token when switching to Google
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
    headers: { 'Content-Type': 'application/json' },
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
  setStoredSessionToken(data.sessionToken);
  return data as { user: Record<string, unknown>; settings: Record<string, unknown>; sessionToken: string };
};

export const signUpWithEmail = async (
  name: string,
  email: string,
  password: string,
) => {
  const res = await fetch('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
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
  setStoredSessionToken(data.sessionToken);
  return data as { user: Record<string, unknown>; settings: Record<string, unknown>; sessionToken: string };
};

export const logOutUser = async (): Promise<void> => {
  const sessionToken = getStoredSessionToken();
  if (sessionToken) {
    await fetch('/api/auth/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${sessionToken}` },
    }).catch(() => {});
    setStoredSessionToken(null);
  }
  cachedWorkspaceToken = null;
  if (auth.currentUser) {
    await signOut(auth).catch(() => {});
  }
};

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  await auth.authStateReady();
  const headers = new Headers(init.headers);
  const user = auth.currentUser;
  if (user) {
    const token = await user.getIdToken();
    headers.set('Authorization', `Bearer ${token}`);
  } else {
    const sessionToken = getStoredSessionToken();
    if (sessionToken) {
      headers.set('Authorization', `Bearer ${sessionToken}`);
    }
  }
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(input, { ...init, headers });
}
