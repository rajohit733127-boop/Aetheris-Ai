import type { Request, Response, NextFunction } from 'express';
import { adminAuth } from '../lib/firebase-admin.ts';
import { hashSessionToken } from '../lib/authCrypto.ts';
import { getUserBySessionTokenHash } from '../lib/repository.ts';

export const SESSION_COOKIE_NAME = 'aetheris_session';

export interface AuthenticatedPrincipal {
  uid: string;
  email?: string;
  name?: string;
  picture?: string;
  authProvider?: 'google' | 'email';
}

export interface AuthRequest extends Request {
  user?: AuthenticatedPrincipal;
}

export function extractSessionCookie(req: Request): string | null {
  const raw = req.headers.cookie;
  if (!raw) return null;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === SESSION_COOKIE_NAME) {
      const value = decodeURIComponent(part.slice(idx + 1).trim());
      return value.startsWith('aeth_') ? value : null;
    }
  }
  return null;
}

function isSameOriginOrCustomHeader(req: Request): boolean {
  if (req.headers['x-requested-with']) return true;
  const origin = req.headers.origin;
  if (!origin) return false;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    return Boolean(expectedHost && originHost === expectedHost);
  } catch {
    return false;
  }
}

async function resolvePrincipal(token: string): Promise<AuthenticatedPrincipal | null> {
  if (!token) return null;

  // Email/password PostgreSQL session token
  if (token.startsWith('aeth_')) {
    const tokenHash = hashSessionToken(token);
    const dbUser = await getUserBySessionTokenHash(tokenHash);
    if (!dbUser) return null;
    return {
      uid: dbUser.uid,
      email: dbUser.email,
      name: dbUser.displayName || dbUser.email.split('@')[0],
      picture: dbUser.photoUrl || undefined,
      authProvider: 'email',
    };
  }

  // Firebase Google OAuth ID token
  const decoded = await adminAuth.verifyIdToken(token);
  return {
    uid: decoded.uid,
    email: decoded.email,
    name: decoded.name,
    picture: decoded.picture,
    authProvider: 'google',
  };
}

function extractToken(req: Request): { token: string | null; fromCookie: boolean } {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    if (token) return { token, fromCookie: false };
  }
  const cookieToken = extractSessionCookie(req);
  if (cookieToken) return { token: cookieToken, fromCookie: true };
  return { token: null, fromCookie: false };
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const { token, fromCookie } = extractToken(req);
  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Missing sign-in token' });
    return;
  }

  const isMutation = req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH' || req.method === 'DELETE';
  if (fromCookie && isMutation && !isSameOriginOrCustomHeader(req)) {
    res.status(403).json({ error: 'Forbidden: Cross-site request blocked' });
    return;
  }

  try {
    const principal = await resolvePrincipal(token);
    if (!principal) {
      res.status(401).json({ error: 'Unauthorized: Invalid or expired session' });
      return;
    }
    req.user = principal;
    next();
  } catch (error) {
    console.error('Error verifying auth token:', error);
    res.status(401).json({ error: 'Unauthorized: Invalid or expired session' });
  }
};

export const optionalAuth = async (
  req: AuthRequest,
  _res: Response,
  next: NextFunction,
): Promise<void> => {
  const { token, fromCookie } = extractToken(req);
  const isMutation = req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH' || req.method === 'DELETE';
  if (token && (!fromCookie || !isMutation || isSameOriginOrCustomHeader(req))) {
    try {
      const principal = await resolvePrincipal(token);
      if (principal) req.user = principal;
    } catch {
      // Leave req.user undefined for optional routes
    }
  }
  next();
};
