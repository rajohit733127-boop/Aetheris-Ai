import type { Request, Response, NextFunction } from 'express';
import { adminAuth } from '../lib/firebase-admin.ts';
import { hashSessionToken } from '../lib/authCrypto.ts';
import { getUserBySessionTokenHash } from '../lib/repository.ts';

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

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: Missing sign-in token' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Empty sign-in token' });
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
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    if (token) {
      try {
        const principal = await resolvePrincipal(token);
        if (principal) req.user = principal;
      } catch {
        // Leave req.user undefined for optional routes
      }
    }
  }
  next();
};
