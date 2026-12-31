import 'dotenv/config';
import crypto from 'crypto';
import express, { type Request, type Response, type NextFunction } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import {
  ai,
  canAccessModel,
  formatGeminiError,
  getRequiredPlanForModel,
  SUBSCRIPTION_PLANS,
  type SubscriptionPlan,
} from './src/lib/gemini.ts';
import { checkDbHealth } from './src/db/index.ts';
import {
  requireAuth,
  optionalAuth,
  extractSessionCookie,
  SESSION_COOKIE_NAME,
  type AuthRequest,
} from './src/middleware/auth.ts';
import {
  adminUpdateUser,
  cancelUserSubscription,
  clearErrorLogs,
  createConversation,
  createEmailUser,
  createFolder,
  createPaymentOrderRecord,
  createUserSession,
  deleteAllConversations,
  deleteConversation,
  deleteFolder,
  deleteUserSession,
  findUserByEmailRaw,
  getAdminOverview,
  getConversationWithMessages,
  getMessagesForSemanticSearch,
  getOrCreateUser,
  getPaymentOrderForUser,
  getUpiPaymentSettings,
  getUserSettings,
  getUserSubscription,
  listAdminPaymentOrders,
  listConversations,
  listFolders,
  listModelConfigs,
  listUserFiles,
  listUserPaymentOrders,
  logUsage,
  markOrderPaidAndActivateSubscription,
  recordUploadedFile,
  reviewAdminPaymentOrder,
  sanitizeUser,
  saveMessage,
  searchMessagesKeyword,
  submitUpiPaymentProof,
  updateConversation,
  updateMessageEmbedding,
  updateModelConfig,
  updateUserDisplayName,
  updateUserPasswordHash,
  upsertUpiPaymentSettings,
  upsertUserSettings,
} from './src/lib/repository.ts';
import {
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  isValidEmail,
  validatePasswordStrength,
  verifyPassword,
} from './src/lib/authCrypto.ts';
import {
  buildConversationTitle,
  cosineSimilarity,
  estimateTokens,
} from './src/utils/chatUtils.ts';
import {
  extractSvgFromText,
  normalizeEditRecipe,
  parseSvgDimensions,
  sanitizeSvg,
} from './src/utils/imageEditor.ts';
import type { AttachmentItem, CitationItem } from './src/db/schema.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
function resolvePort(): number {
  const portFlagIdx = process.argv.indexOf('--port');
  if (portFlagIdx !== -1 && process.argv[portFlagIdx + 1]) {
    const parsed = Number(process.argv[portFlagIdx + 1]);
    if (Number.isInteger(parsed) && parsed > 0) return parsed;
  }
  const appPort = Number(process.env.APP_PORT || process.env.DEFAULT_APP_PORT || 0);
  if (Number.isInteger(appPort) && appPort > 0) return appPort;
  const rawPort = Number(process.env.PORT || 0);
  const nginxPort = Number(process.env.NGINX_PORT || 0);
  if (Number.isInteger(rawPort) && rawPort > 0 && rawPort !== nginxPort) return rawPort;
  return 3000;
}
const PORT = resolvePort();
const isProduction = process.env.NODE_ENV === 'production';

// Simple bounded in-memory rate limiter
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
const MAX_RATE_BUCKETS = 2000;
function pruneRateBuckets(now: number): void {
  if (rateBuckets.size <= MAX_RATE_BUCKETS) return;
  for (const [k, v] of rateBuckets.entries()) {
    if (now > v.resetAt) rateBuckets.delete(k);
  }
  if (rateBuckets.size > MAX_RATE_BUCKETS) {
    const excess = rateBuckets.size - MAX_RATE_BUCKETS;
    const keys = rateBuckets.keys();
    for (let i = 0; i < excess; i++) {
      const next = keys.next();
      if (next.done) break;
      rateBuckets.delete(next.value);
    }
  }
}

function rateLimit(maxPerMinute: number) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    const key = `${req.user?.uid || req.ip || 'anon'}:${req.path}`;
    const now = Date.now();
    pruneRateBuckets(now);
    const bucket = rateBuckets.get(key);
    if (!bucket || now > bucket.resetAt) {
      rateBuckets.set(key, { count: 1, resetAt: now + 60_000 });
      next();
      return;
    }
    if (bucket.count >= maxPerMinute) {
      res.status(429).json({ error: 'Rate limit exceeded. Please wait a moment and try again.' });
      return;
    }
    bucket.count += 1;
    next();
  };
}

function setSessionCookie(res: Response, token: string, expiresAt: Date): void {
  const maxAge = Math.max(0, Math.floor((expiresAt.getTime() - Date.now()) / 1000));
  res.append(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=${maxAge}`,
  );
}

function clearSessionCookie(res: Response): void {
  res.append(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=0`,
  );
}

// Track active deep research sessions started by this server for ownership checks
const researchOwners = new Map<string, string>();

// Billing verification secret (runtime env override or ephemeral CSPRNG secret)
const BILLING_HMAC_SECRET = process.env.BILLING_HMAC_SECRET || crypto.randomBytes(32).toString('hex');
const RAZORPAY_KEY_ID = (process.env.RAZORPAY_KEY_ID || '').trim();
const RAZORPAY_KEY_SECRET = (process.env.RAZORPAY_KEY_SECRET || '').trim();
const HAS_LIVE_RAZORPAY = Boolean(RAZORPAY_KEY_ID && RAZORPAY_KEY_SECRET);

function signVerificationToken(orderCode: string, nonce: string): string {
  return crypto
    .createHmac('sha256', BILLING_HMAC_SECRET)
    .update(`${orderCode}:${nonce}`)
    .digest('hex');
}

function safeCompareHex(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

const ALLOWED_CHAT_MODELS = new Set([
  'gemini-3.5-flash-lite',
  'gemini-3-flash-preview',
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash',
  'gemini-helium',
  'gemini-4-hydrogen',
  'gemini-4-carbon',
  'gemini-4-neon',
]);

const ALLOWED_RESEARCH_AGENTS = new Set([
  'deep-research-preview-04-2026',
  'deep-research-max-preview-04-2026',
]);

function isDeveloperIdentityQuestion(prompt: string): boolean {
  const cleaned = prompt.trim();
  if (!cleaned || cleaned.length > 75) return false;
  if (/\b(and|also|plus|explain|write|code|calculate|solve|equals?|what\s+is\s+\d)\b/i.test(cleaned)) {
    return false;
  }
  return (
    /\bwho\b.{0,32}\b(developer|creator|maker|owner|author|builder|founder|programmer|coder)\b/i.test(cleaned) ||
    /\bwho\b.{0,24}\b(developed|created|built|made|designed|owns|trained|coded|programmed|invented)\b.{0,24}\b(you|u|aetheris|this\s+(?:ai|app|bot|chatbot|assistant|web|website))\b/i.test(cleaned) ||
    /\b(tell\s+me\s+about|what(?:'s|\s+is)\s+the\s+name\s+of|name)\b.{0,24}\b(your|the)\s+(developer|creator|maker|owner|author|builder)\b/i.test(cleaned) ||
    /\b(your|the)\s+(developer|creator|maker|owner)\s+name\b/i.test(cleaned) ||
    /\b(tumhe|tujhe|aapko|is\s+ai\s+ko)\b.{0,24}\b(kisne\s+banaya|developer|creator)\b/i.test(cleaned)
  );
}

const DEVELOPER_IDENTITY_REPLY =
  'I am **Aetheris AI**, developed by **Rohit Roy**, a Class VIII student at **PM Shri Jawahar Navodaya Vidyalaya**. Rohit created Aetheris AI to help with smart research, reasoning, coding, live web search, maps, study help, and visual design.';

function buildSystemInstruction(mode: string, customInstruction?: string): string {
  const base = [
    'You are Aetheris AI, a precision AI research, reasoning, coding, and engineering assistant created and developed by Rohit Roy (Class VIII student at PM Shri Jawahar Navodaya Vidyalaya).',
    'STRICT IDENTITY RULE: Whenever anyone asks who developed, created, built, made, designed, trained, coded, or owns you (or asks "who is your developer?", "who made you?", or "who are you?"), you MUST always answer clearly that you were developed by **Rohit Roy** (Class VIII, **PM Shri Jawahar Navodaya Vidyalaya**). NEVER say you were developed by Google, Google\'s technical team, Alphabet, Gemini, OpenAI, or any other company.',
    'Format answers cleanly in Markdown with tables and LaTeX math ($...$ / $$...$$) where helpful.',
  ].join('\n\n');
  const modeMap: Record<string, string> = {
    chat: 'Provide clear, accurate, direct answers tailored to the user question. Note that Aetheris includes free built-in Image Design and Photo Redesign tools right in chat (users can switch to Image Design mode or ask directly to redesign an attached image or generate vector artwork).',
    reasoning:
      'Think systematically step-by-step. Verify edge cases, assumptions, and mathematical derivations before presenting a concise final answer.',
    coding:
      'Act as a principal software engineer. Write clean, typed, production-ready code with clear explanations, edge-case handling, and complexity notes when relevant.',
    study:
      'Act as an expert tutor. Break down concepts intuitively from first principles, include worked examples, and finish with a short practice check.',
    search:
      'Use web search grounding to answer with up-to-date, verifiable facts and clear source context.',
    maps:
      'Use Google Maps grounding to recommend accurate real-world places with locations, key highlights, and grounded details.',
    image:
      'Act as a senior graphic and visual designer helping users generate clean vector artwork and redesign uploaded images.',
    research:
      'Synthesize an executive-grade structured research briefing with key findings, trade-offs, data tables, and citations.',
  };
  const parts = [base, modeMap[mode] || modeMap.chat];
  if (customInstruction && customInstruction.trim()) {
    parts.push(`User custom preferences: ${customInstruction.trim().slice(0, 1500)}`);
  }
  return parts.join('\n\n');
}

function extractCitationsFromSteps(steps: unknown[]): CitationItem[] {
  const map = new Map<string, CitationItem>();
  for (const rawStep of steps) {
    const step = rawStep as Record<string, unknown>;
    if (step?.type === 'google_maps_result' && Array.isArray(step.result)) {
      for (const res of step.result) {
        const resObj = res as Record<string, unknown>;
        if (Array.isArray(resObj?.places)) {
          for (const place of resObj.places) {
            const p = place as Record<string, unknown>;
            if (typeof p?.url === 'string' && p.url) {
              map.set(p.url, {
                url: p.url,
                title: typeof p.name === 'string' ? p.name : 'Google Maps Place',
                type: 'map',
                reviewSnippets: Array.isArray(p.review_snippets) ? p.review_snippets : undefined,
              });
            }
          }
        }
      }
    } else if (step?.type === 'model_output' && Array.isArray(step.content)) {
      for (const block of step.content) {
        const b = block as Record<string, unknown>;
        if (b?.type === 'text' && Array.isArray(b.annotations)) {
          for (const annRaw of b.annotations) {
            const ann = annRaw as Record<string, unknown>;
            if (typeof ann?.url === 'string' && ann.url && !map.has(ann.url)) {
              if (ann.type === 'place_citation') {
                map.set(ann.url, {
                  url: ann.url,
                  title: typeof ann.name === 'string' ? ann.name : 'Google Maps Place',
                  type: 'map',
                  reviewSnippets: Array.isArray(ann.review_snippets)
                    ? ann.review_snippets
                    : undefined,
                });
              } else if (ann.type === 'url_citation') {
                map.set(ann.url, {
                  url: ann.url,
                  title: typeof ann.title === 'string' ? ann.title : ann.url,
                  type: 'web',
                });
              }
            }
          }
        }
      }
    }
  }
  return Array.from(map.values());
}

function extractErrorStatus(err: unknown): number {
  const formatted = formatGeminiError(err);
  return formatted.status;
}

function isQuotaOrPaidTierError(err: unknown): boolean {
  const status = extractErrorStatus(err);
  if (status === 429 || status === 402 || status === 404 || status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  const msg = err instanceof Error ? err.message : String(err);
  return /(quota|paid tier|billing|resource_exhausted|rate limit|free tier|no longer available|high demand|overloaded|unavailable|timed out|timeout|aborted|deadline_exceeded|econnreset|etimedout|epipe|socket hang up|fetch failed|bad gateway|internal error)/i.test(msg);
}

function resolveFallbackThinkingLevel(requestedModel: string, mode: string): 'high' | 'medium' | 'minimal' {
  if (
    requestedModel === 'gemini-4-neon' ||
    requestedModel === 'gemini-4-carbon' ||
    requestedModel === 'gemini-4-hydrogen' ||
    requestedModel === 'gemini-3-flash-preview' ||
    mode === 'reasoning'
  ) {
    return 'high';
  }
  if (requestedModel === 'gemini-helium' || mode === 'coding' || mode === 'study' || mode === 'research') {
    return 'medium';
  }
  return 'minimal';
}

function enhanceSystemInstructionForProfile(base: string, requestedModel: string): string {
  if (requestedModel === 'gemini-4-neon') {
    return `${base}\n\n[Depth Profile: Aetheris Neon — Pro Flagship]\nDeliver flagship-depth engineering, coding, and STEM solutions with clean architecture, edge cases, and precise verification.`;
  }
  if (requestedModel === 'gemini-4-carbon') {
    return `${base}\n\n[Depth Profile: Aetheris Carbon — Pro Deep Reasoning]\nApply rigorous step-by-step analysis, verify mathematical proofs and root causes, and highlight subtle trade-offs clearly.`;
  }
  if (requestedModel === 'gemini-4-hydrogen') {
    return `${base}\n\n[Depth Profile: Aetheris Hydrogen — Plus Analytical]\nBreak down multi-step problems systematically with clear worked reasoning and structured takeaways.`;
  }
  if (requestedModel === 'gemini-helium') {
    return `${base}\n\n[Depth Profile: Aetheris Helium — Plus Everyday Pro]\nRespond with sharp clarity, well-structured formatting, and helpful depth.`;
  }
  if (requestedModel === 'gemini-3-flash-preview') {
    return `${base}\n\n[Depth Profile: Aetheris 3 Flash — Analytical Reasoning]\nWork through constraints systematically, double-check logic and calculations, and summarize conclusions clearly.`;
  }
  return base;
}

async function fetchFreePlaceResults(query: string): Promise<CitationItem[]> {
  try {
    const cleaned = query
      .replace(/^(where\s+is|find|locate|directions\s+to|show\s+me|what\s+is\s+the\s+address\s+of)\s+/i, '')
      .replace(/[?!.]+$/g, '')
      .trim()
      .slice(0, 120);
    if (!cleaned) return [];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=3&q=${encodeURIComponent(cleaned)}`;
      const resp = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'AetherisAI/1.0 (https://github.com/aetheris-ai)',
          Accept: 'application/json',
        },
      });
      if (!resp.ok) return [];
      const rows = (await resp.json()) as Array<{
        display_name?: string;
        lat?: string;
        lon?: string;
        type?: string;
      }>;
      if (!Array.isArray(rows) || rows.length === 0) return [];
      return rows
        .filter((r) => r?.display_name && r?.lat && r?.lon)
        .map((r) => ({
          url: `https://www.openstreetmap.org/?mlat=${r.lat}&mlon=${r.lon}#map=15/${r.lat}/${r.lon}`,
          title: `${r.display_name} (${Number(r.lat).toFixed(4)}, ${Number(r.lon).toFixed(4)})`,
          type: 'map' as const,
        }));
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return [];
  }
}

async function computeEmbeddingSafe(text: string): Promise<number[] | null> {
  const trimmed = text.trim().slice(0, 4000);
  if (!trimmed) return null;
  try {
    const res = await ai.models.embedContent({
      model: 'gemini-embedding-2',
      contents: [trimmed],
    });
    const values = res.embeddings?.[0]?.values;
    if (Array.isArray(values) && values.length > 0) {
      return values;
    }
    return null;
  } catch (err) {
    console.error('Embedding generation skipped:', err instanceof Error ? err.message : err);
    return null;
  }
}

async function requireAdmin(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  try {
    const dbUser = await getOrCreateUser({
      uid: req.user.uid,
      email: req.user.email || '',
      displayName: req.user.name || '',
      photoUrl: req.user.picture || '',
    });
    if (dbUser.role !== 'admin') {
      res.status(403).json({ error: 'Administrator privileges required' });
      return;
    }
    next();
  } catch (err) {
    console.error('Admin check error:', err);
    res.status(500).json({ error: 'Failed to verify administrator access' });
  }
}

async function bootstrap() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Enforce HTTPS on external proxied HTTP requests
  app.use((req: Request, res: Response, next: NextFunction) => {
    const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    const isLocalHost = /^(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?$/i.test(rawHost);
    if (forwardedProto === 'http' && !isLocalHost && /^[a-z0-9.-]+(:\d+)?$/i.test(rawHost)) {
      res.redirect(301, `https://${rawHost}${req.originalUrl}`);
      return;
    }

    // Security headers (iframe-safe for AI Studio preview, no X-Frame-Options)
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    if (isProduction || forwardedProto === 'https' || !isLocalHost) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
    }
    const cspDirectives = [
      "default-src 'self'",
      "base-uri 'self'",
      "object-src 'none'",
      "frame-ancestors 'self' https://*.google.com https://aistudio.google.com https://*.run.app",
      "script-src 'self' 'unsafe-inline' https://apis.google.com https://*.gstatic.com",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' data: https://fonts.gstatic.com",
      "img-src 'self' data: blob: https:",
      "connect-src 'self' https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com https://nominatim.openstreetmap.org https://fonts.googleapis.com https://fonts.gstatic.com",
      "frame-src 'self' https://*.firebaseapp.com https://accounts.google.com",
      "worker-src 'self' blob:",
    ];
    if (!isLocalHost) {
      cspDirectives.push('upgrade-insecure-requests');
    }
    res.setHeader('Content-Security-Policy', cspDirectives.join('; '));
    next();
  });

  app.use(express.json({ limit: '16mb' }));

  // Health check including live PostgreSQL status & latency
  app.get('/api/health', async (_req: Request, res: Response) => {
    const dbStatus = await checkDbHealth();
    res.status(dbStatus.ok ? 200 : 503).json({
      status: dbStatus.ok ? 'ok' : 'degraded',
      service: 'aetheris-ai',
      database: dbStatus,
    });
  });

  // Public models catalog
  app.get('/api/models', async (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const models = await listModelConfigs();
    res.json({ models });
  });

  // Email & Password Authentication (PostgreSQL + scrypt + opaque hashed sessions)
  app.post('/api/auth/register', rateLimit(15), async (req: AuthRequest, res: Response) => {
    try {
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const displayName =
        typeof req.body?.displayName === 'string' ? req.body.displayName.trim().slice(0, 80) : '';

      if (!isValidEmail(email)) {
        res.status(400).json({ error: 'Please enter a valid email address.' });
        return;
      }
      const pwCheck = validatePasswordStrength(password);
      if (!pwCheck.ok) {
        res.status(400).json({ error: pwCheck.error });
        return;
      }

      const existing = await findUserByEmailRaw(email);
      if (existing) {
        if (existing.authProvider === 'google' && !existing.passwordHash) {
          res.status(409).json({
            error: 'This email is already linked to a Google account. Please sign in with Google.',
          });
          return;
        }
        res.status(409).json({
          error: 'An account with this email already exists. Please sign in instead.',
        });
        return;
      }

      const passwordHash = hashPassword(password);
      const user = await createEmailUser({
        email,
        displayName: displayName || email.split('@')[0],
        passwordHash,
      });
      const { rawToken, tokenHash, expiresAt } = generateSessionToken();
      await createUserSession(user.id, tokenHash, expiresAt);
      const settings = await getUserSettings(user.id);

      setSessionCookie(res, rawToken, expiresAt);
      res.status(201).json({
        user,
        settings,
        sessionToken: rawToken,
      });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Unable to create account right now.',
      });
    }
  });

  app.post('/api/auth/login', rateLimit(20), async (req: AuthRequest, res: Response) => {
    try {
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (!isValidEmail(email) || !password) {
        res.status(400).json({ error: 'Please enter both your email address and password.' });
        return;
      }

      const existing = await findUserByEmailRaw(email);
      if (!existing) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }
      if (!existing.passwordHash) {
        res.status(401).json({
          error: 'This account uses Google Sign-In. Please continue with Google.',
        });
        return;
      }
      if (!verifyPassword(password, existing.passwordHash)) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }
      if (!existing.isActive) {
        res.status(403).json({ error: 'Your account has been deactivated by an administrator.' });
        return;
      }

      const { rawToken, tokenHash, expiresAt } = generateSessionToken();
      await createUserSession(existing.id, tokenHash, expiresAt);
      const settings = await getUserSettings(existing.id);

      setSessionCookie(res, rawToken, expiresAt);
      res.json({
        user: sanitizeUser(existing),
        settings,
        sessionToken: rawToken,
      });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Unable to sign in right now.',
      });
    }
  });

  app.post('/api/auth/logout', async (req: Request, res: Response) => {
    const authHeader = req.headers.authorization;
    let token: string | null = null;
    if (authHeader && authHeader.startsWith('Bearer aeth_')) {
      token = authHeader.slice('Bearer '.length).trim();
    } else {
      token = extractSessionCookie(req);
    }
    if (token) {
      await deleteUserSession(hashSessionToken(token));
    }
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  // Safe session probe returning HTTP 200 for guests (avoids 401 console noise)
  app.get('/api/auth/session', optionalAuth, async (req: AuthRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!req.user?.uid) {
      res.json({ authenticated: false });
      return;
    }
    res.json({ authenticated: true, uid: req.user.uid });
  });

  app.post('/api/auth/change-password', requireAuth, rateLimit(10), async (req: AuthRequest, res: Response) => {
    try {
      const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
      const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
      const pwCheck = validatePasswordStrength(newPassword);
      if (!pwCheck.ok) {
        res.status(400).json({ error: pwCheck.error });
        return;
      }

      const existing = await findUserByEmailRaw(req.user!.email || '');
      if (!existing || !existing.passwordHash) {
        res.status(400).json({ error: 'Password changes are only available for email/password accounts.' });
        return;
      }
      if (!verifyPassword(currentPassword, existing.passwordHash)) {
        res.status(401).json({ error: 'Current password is incorrect.' });
        return;
      }

      await updateUserPasswordHash(existing.id, hashPassword(newPassword));
      res.json({ ok: true });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Could not update password.',
      });
    }
  });

  // Current user & settings
  app.get('/api/me', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const dbUser = await getOrCreateUser({
        uid: req.user!.uid,
        email: req.user!.email || '',
        displayName: req.user!.name || '',
        photoUrl: req.user!.picture || '',
      });
      const [settings, subscription] = await Promise.all([
        getUserSettings(dbUser.id),
        getUserSubscription(dbUser.id),
      ]);
      res.json({
        user: dbUser,
        settings,
        subscription: {
          ...subscription,
          gatewayMode: HAS_LIVE_RAZORPAY ? 'razorpay' : 'sandbox',
        },
      });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load profile' });
    }
  });

  app.patch('/api/me', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const dbUser = await getOrCreateUser({
        uid: req.user!.uid,
        email: req.user!.email || '',
        displayName: req.user!.name || '',
        photoUrl: req.user!.picture || '',
      });
      const displayName = typeof req.body?.displayName === 'string' ? req.body.displayName : '';
      const updated = await updateUserDisplayName(dbUser.id, displayName);
      res.json({ user: updated });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to update profile' });
    }
  });

  app.get('/api/settings', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const dbUser = await getOrCreateUser({
        uid: req.user!.uid,
        email: req.user!.email || '',
      });
      const settings = await getUserSettings(dbUser.id);
      res.json({ settings });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to fetch settings' });
    }
  });

  app.put('/api/settings', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const dbUser = await getOrCreateUser({
        uid: req.user!.uid,
        email: req.user!.email || '',
      });
      const settings = await upsertUserSettings(dbUser.id, req.body || {});
      res.json({ settings });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to save settings' });
    }
  });

  // Folders CRUD
  app.get('/api/folders', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const dbUser = await getOrCreateUser({ uid: req.user!.uid, email: req.user!.email || '' });
      const rows = await listFolders(dbUser.id);
      res.json({ folders: rows });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load folders' });
    }
  });

  app.post('/api/folders', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      if (!name) {
        res.status(400).json({ error: 'Folder name is required' });
        return;
      }
      const dbUser = await getOrCreateUser({ uid: req.user!.uid, email: req.user!.email || '' });
      const folder = await createFolder(dbUser.id, name, req.body?.color || '#1D4ED8');
      res.status(201).json({ folder });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to create folder' });
    }
  });

  app.delete('/api/folders/:id', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) {
        res.status(400).json({ error: 'Invalid folder ID' });
        return;
      }
      const dbUser = await getOrCreateUser({ uid: req.user!.uid, email: req.user!.email || '' });
      await deleteFolder(dbUser.id, id);
      res.json({ ok: true });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to delete folder' });
    }
  });

  // Conversations CRUD
  app.get('/api/conversations', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const dbUser = await getOrCreateUser({ uid: req.user!.uid, email: req.user!.email || '' });
      const rows = await listConversations(dbUser.id);
      res.json({ conversations: rows });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to fetch conversations' });
    }
  });

  app.post('/api/conversations', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const dbUser = await getOrCreateUser({ uid: req.user!.uid, email: req.user!.email || '' });
      const conversation = await createConversation(dbUser.id, {
        title: req.body?.title,
        model: req.body?.model,
        mode: req.body?.mode,
        folderId: typeof req.body?.folderId === 'number' ? req.body.folderId : null,
        systemPrompt: req.body?.systemPrompt,
      });
      res.status(201).json({ conversation });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to create conversation' });
    }
  });

  app.delete('/api/conversations/all', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const dbUser = await getOrCreateUser({ uid: req.user!.uid, email: req.user!.email || '' });
      await deleteAllConversations(dbUser.id);
      res.json({ ok: true });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to clear history' });
    }
  });

  app.get('/api/conversations/:id', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) {
        res.status(400).json({ error: 'Invalid conversation ID' });
        return;
      }
      const dbUser = await getOrCreateUser({ uid: req.user!.uid, email: req.user!.email || '' });
      const data = await getConversationWithMessages(dbUser.id, id);
      if (!data) {
        res.status(404).json({ error: 'Conversation not found' });
        return;
      }
      res.json(data);
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load conversation' });
    }
  });

  app.patch('/api/conversations/:id', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) {
        res.status(400).json({ error: 'Invalid conversation ID' });
        return;
      }
      const dbUser = await getOrCreateUser({ uid: req.user!.uid, email: req.user!.email || '' });
      const updated = await updateConversation(dbUser.id, id, req.body || {});
      if (!updated) {
        res.status(404).json({ error: 'Conversation not found' });
        return;
      }
      res.json({ conversation: updated });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to update conversation' });
    }
  });

  app.delete('/api/conversations/:id', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) {
        res.status(400).json({ error: 'Invalid conversation ID' });
        return;
      }
      const dbUser = await getOrCreateUser({ uid: req.user!.uid, email: req.user!.email || '' });
      await deleteConversation(dbUser.id, id);
      res.json({ ok: true });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to delete conversation' });
    }
  });

  app.get('/api/files', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const dbUser = await getOrCreateUser({ uid: req.user!.uid, email: req.user!.email || '' });
      const files = await listUserFiles(dbUser.id);
      res.json({ files });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to fetch files' });
    }
  });

  // Streaming multi-turn AI chat
  app.post('/api/chat/stream', optionalAuth, rateLimit(40), async (req: AuthRequest, res: Response) => {
    const startTime = Date.now();
    const {
      conversationId,
      message,
      history,
      model: requestedModel,
      mode: requestedMode,
      systemInstruction,
      attachments,
      location,
      saveHistory = true,
    } = req.body || {};

    const promptText = typeof message === 'string' ? message.trim() : '';
    if (!promptText && (!Array.isArray(attachments) || attachments.length === 0)) {
      res.status(400).json({ error: 'Message content or attachment is required.' });
      return;
    }

    const model = ALLOWED_CHAT_MODELS.has(requestedModel) ? requestedModel : 'gemini-3.5-flash-lite';
    const mode = typeof requestedMode === 'string' ? requestedMode : 'chat';
    const requiredPlan = getRequiredPlanForModel(model);

    // Resolve caller's subscription plan BEFORE opening the SSE stream so 403 gating is clean
    let preResolvedDbUser: Awaited<ReturnType<typeof getOrCreateUser>> | null = null;
    let userPlan: SubscriptionPlan = 'free';
    if (req.user) {
      try {
        preResolvedDbUser = await getOrCreateUser({
          uid: req.user.uid,
          email: req.user.email || '',
          displayName: req.user.name || '',
          photoUrl: req.user.picture || '',
        });
        const sub = await getUserSubscription(preResolvedDbUser.id);
        userPlan = sub.plan;
      } catch (err) {
        console.error('Subscription check error:', err);
      }
    }

    if (!canAccessModel(userPlan, model)) {
      const planLabel = SUBSCRIPTION_PLANS[requiredPlan].name;
      const planPrice = SUBSCRIPTION_PLANS[requiredPlan].priceInr;
      res.status(403).json({
        error: req.user
          ? `This model requires Aetheris ${planLabel} (₹${planPrice}/mo). Upgrade your plan to unlock it.`
          : `Sign in and upgrade to Aetheris ${planLabel} (₹${planPrice}/mo) to use this model.`,
        requiredPlan,
        upgradeRequired: true,
      });
      return;
    }

    const fullSystemInstruction = buildSystemInstruction(mode, systemInstruction);

    // Prepare SSE headers
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const writeEvent = (payload: Record<string, unknown>) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    };

    let dbUserId: number | null = null;
    let activeConversationId: number | null =
      typeof conversationId === 'number' && Number.isInteger(conversationId) ? conversationId : null;
    let clientDisconnected = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        clientDisconnected = true;
      }
    });

    try {
      if (req.user) {
        const dbUser =
          preResolvedDbUser ||
          (await getOrCreateUser({
            uid: req.user.uid,
            email: req.user.email || '',
            displayName: req.user.name || '',
            photoUrl: req.user.picture || '',
          }));
        dbUserId = dbUser.id;
        if (!dbUser.isActive) {
          writeEvent({ type: 'error', error: 'Your account has been deactivated by an administrator.' });
          res.end();
          return;
        }
        if (saveHistory) {
          if (!activeConversationId) {
            const conv = await createConversation(dbUser.id, {
              title: buildConversationTitle(promptText || 'Attachment Analysis'),
              model,
              mode,
              systemPrompt: systemInstruction || '',
            });
            activeConversationId = conv.id;
            writeEvent({ type: 'conversation', conversation: conv });
          } else {
            await updateConversation(dbUser.id, activeConversationId, { model, mode });
          }
        }
      }

      // Guarantee accurate developer identity for direct questions across every model
      if (
        promptText &&
        (!Array.isArray(attachments) || attachments.length === 0) &&
        isDeveloperIdentityQuestion(promptText)
      ) {
        if (dbUserId && activeConversationId && saveHistory) {
          await saveMessage({
            conversationId: activeConversationId,
            role: 'user',
            content: promptText,
            model,
            mode,
            attachments: null,
            promptTokens: estimateTokens(promptText),
          });
          await saveMessage({
            conversationId: activeConversationId,
            role: 'assistant',
            content: DEVELOPER_IDENTITY_REPLY,
            model,
            mode,
            completionTokens: estimateTokens(DEVELOPER_IDENTITY_REPLY),
          });
        }
        writeEvent({ type: 'delta', text: DEVELOPER_IDENTITY_REPLY });
        writeEvent({
          type: 'done',
          conversationId: activeConversationId,
          model,
          effectiveModel: model,
          content: DEVELOPER_IDENTITY_REPLY,
          thinking: '',
          citations: [],
          latencyMs: Date.now() - startTime,
        });
        res.end();
        return;
      }

      // Build multimodal content blocks for current turn
      const currentContent: Array<Record<string, unknown>> = [];
      const attachmentMeta: AttachmentItem[] = [];
      let extractedFileContext = '';

      if (Array.isArray(attachments)) {
        for (const att of attachments.slice(0, 5)) {
          if (!att || typeof att.name !== 'string') continue;
          const mimeType = typeof att.mimeType === 'string' ? att.mimeType : 'application/octet-stream';
          const size = typeof att.size === 'number' ? att.size : 0;
          if (att.kind === 'image' && typeof att.dataBase64 === 'string' && att.dataBase64) {
            currentContent.push({
              type: 'image',
              mime_type: mimeType,
              data: att.dataBase64,
            });
            attachmentMeta.push({ name: att.name, mimeType, size, kind: 'image' });
          } else if (mimeType === 'application/pdf' && typeof att.dataBase64 === 'string' && att.dataBase64) {
            currentContent.push({
              type: 'document',
              mime_type: 'application/pdf',
              data: att.dataBase64,
            });
            attachmentMeta.push({ name: att.name, mimeType, size, kind: 'file' });
          } else if (typeof att.extractedText === 'string' && att.extractedText.trim()) {
            extractedFileContext += `\n\n--- Attached file: ${att.name} ---\n${att.extractedText.slice(0, 20000)}\n--- End of ${att.name} ---`;
            attachmentMeta.push({ name: att.name, mimeType, size, kind: 'file' });
          }

          if (dbUserId && saveHistory) {
            void recordUploadedFile({
              userId: dbUserId,
              conversationId: activeConversationId,
              name: att.name,
              mimeType,
              sizeBytes: size,
              extractedText: typeof att.extractedText === 'string' ? att.extractedText : null,
            });
          }
        }
      }

      const finalUserText = `${promptText}${extractedFileContext}`.trim() || 'Analyze the attached content.';
      currentContent.push({ type: 'text', text: finalUserText });

      // Build stateless multi-turn input array (safe across all models & sessions)
      const turnInput: Array<Record<string, unknown>> = [];
      if (Array.isArray(history)) {
        for (const h of history.slice(-16)) {
          if (!h || typeof h.content !== 'string' || !h.content.trim()) continue;
          if (h.role === 'user') {
            turnInput.push({
              type: 'user_input',
              content: [{ type: 'text', text: h.content.slice(0, 12000) }],
            });
          } else if (h.role === 'assistant') {
            turnInput.push({
              type: 'model_output',
              content: [{ type: 'text', text: h.content.slice(0, 16000) }],
            });
          }
        }
      }
      turnInput.push({ type: 'user_input', content: currentContent });

      // Tools selection (never combine google_maps with google_search)
      const tools: Array<Record<string, unknown>> = [];
      if (mode === 'maps') {
        const mapsTool: Record<string, unknown> = { type: 'google_maps' };
        if (
          location &&
          typeof location.latitude === 'number' &&
          typeof location.longitude === 'number'
        ) {
          mapsTool.latitude = location.latitude;
          mapsTool.longitude = location.longitude;
        }
        tools.push(mapsTool);
      } else if (mode === 'search' || mode === 'research') {
        tools.push({ type: 'google_search' });
      }

      // Generation config honoring model capabilities & mode sections (Reasoning, Coding, Study, etc.)
      const generationConfig: Record<string, unknown> = {};
      if (
        model === 'gemini-4-neon' ||
        model === 'gemini-4-carbon' ||
        model === 'gemini-4-hydrogen' ||
        model === 'gemini-3-flash-preview' ||
        mode === 'reasoning'
      ) {
        generationConfig.thinking_level = 'high';
      } else if (model === 'gemini-helium' || mode === 'coding' || mode === 'study' || mode === 'research') {
        generationConfig.thinking_level = 'medium';
      } else if (model === 'gemini-3.5-flash-lite' || model === 'gemini-3.1-flash-lite') {
        generationConfig.thinking_level = 'minimal';
      }

      const interactionParams: Record<string, unknown> = {
        model,
        input: turnInput,
        system_instruction: fullSystemInstruction,
        stream: true,
        store: false,
      };
      if (tools.length > 0) interactionParams.tools = tools;
      if (Object.keys(generationConfig).length > 0) {
        interactionParams.generation_config = generationConfig;
      }

      const promptTokens = estimateTokens(
        `${fullSystemInstruction}\n${turnInput.map((t) => JSON.stringify(t)).join('\n')}`,
      );

      // Persist user message before streaming
      let savedUserMsgId: number | null = null;
      if (dbUserId && activeConversationId && saveHistory) {
        const savedUserMsg = await saveMessage({
          conversationId: activeConversationId,
          role: 'user',
          content: promptText || `Uploaded ${attachmentMeta.map((a) => a.name).join(', ')}`,
          model,
          mode,
          attachments: attachmentMeta.length > 0 ? attachmentMeta : null,
          promptTokens,
        });
        savedUserMsgId = savedUserMsg.id;
        void computeEmbeddingSafe(promptText).then((emb) => {
          if (emb && savedUserMsgId) void updateMessageEmbedding(savedUserMsgId, emb);
        });
      }

      let effectiveModel = model;
      let freeMapCitations: CitationItem[] = [];
      let stream: AsyncIterable<Record<string, unknown>>;

      const openStreamWithParams = async (params: Record<string, unknown>) => {
        return (await (ai.interactions.create as unknown as (
          p: Record<string, unknown>,
          opts?: { maxRetries?: number; timeout?: number },
        ) => Promise<AsyncIterable<Record<string, unknown>>>)(params, {
          maxRetries: 0,
          timeout: 25000,
        }));
      };

      try {
        stream = await openStreamWithParams(interactionParams);
      } catch (primaryErr) {
        if (!isQuotaOrPaidTierError(primaryErr)) {
          throw primaryErr;
        }

        // Automatic zero-paid-key fallback: enrich Maps queries with free OpenStreetMap Nominatim results
        let fallbackInput = turnInput;
        if (mode === 'maps' && promptText) {
          freeMapCitations = await fetchFreePlaceResults(promptText);
          if (freeMapCitations.length > 0) {
            const placeContext = freeMapCitations
              .map((p, i) => `${i + 1}. ${p.title} — ${p.url}`)
              .join('\n');
            fallbackInput = [
              ...turnInput.slice(0, -1),
              {
                type: 'user_input',
                content: [
                  ...currentContent.slice(0, -1),
                  {
                    type: 'text',
                    text: `${finalUserText}\n\n[Live OpenStreetMap geocoding results for grounding:]\n${placeContext}\n\nUse these verified coordinates/names where relevant to answer accurately.`,
                  },
                ],
              },
            ];
          }
        }

        // Retry without paid grounding tools on free-tier models.
        // Skip retrying the exact model that just failed without tools unless tools were attached.
        const hadPaidTools = tools.length > 0;
        const rawCandidates = ['gemini-3-flash-preview', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
        const fallbackCandidates = rawCandidates.filter(
          (candidate) => hadPaidTools || candidate !== model,
        );
        if (fallbackCandidates.length === 0) {
          fallbackCandidates.push('gemini-3.5-flash-lite');
        }
        let recovered: AsyncIterable<Record<string, unknown>> | null = null;
        let lastFallbackErr: unknown = primaryErr;

        const desiredThinking = resolveFallbackThinkingLevel(model, mode);
        const enhancedInstruction = enhanceSystemInstructionForProfile(fullSystemInstruction, model);

        for (const candidate of fallbackCandidates) {
          try {
            const fallbackParams: Record<string, unknown> = {
              model: candidate,
              input: fallbackInput,
              system_instruction: enhancedInstruction,
              stream: true,
              store: false,
              generation_config: { thinking_level: desiredThinking },
            };
            recovered = await openStreamWithParams(fallbackParams);
            effectiveModel = candidate;
            break;
          } catch (fbErr) {
            lastFallbackErr = fbErr;
            if (!isQuotaOrPaidTierError(fbErr)) {
              throw fbErr;
            }
          }
        }

        if (!recovered) {
          throw lastFallbackErr;
        }
        stream = recovered;
      }

      let fullText = '';
      let fullThinking = '';
      const collectedSteps: unknown[] = [];

      const consumeStream = async (targetStream: AsyncIterable<Record<string, unknown>>) => {
        for await (const event of targetStream) {
          if (clientDisconnected) break;
          const eventType = String(event.event_type || event.type || '');
          if (eventType === 'step.delta') {
            const delta = event.delta as Record<string, unknown> | undefined;
            if (delta?.type === 'text' && typeof delta.text === 'string' && delta.text) {
              fullText += delta.text;
              writeEvent({ type: 'delta', text: delta.text });
            } else if (delta?.type === 'thought' && typeof delta.text === 'string' && delta.text) {
              fullThinking += delta.text;
              writeEvent({ type: 'thinking', text: delta.text });
            }
          } else if (eventType === 'step.stop' && event.step) {
            collectedSteps.push(event.step);
          } else if (eventType === 'interaction.completed') {
            const inter = event.interaction as Record<string, unknown> | undefined;
            if (inter && Array.isArray(inter.steps)) {
              collectedSteps.push(...inter.steps);
            }
          }
        }
      };

      try {
        await consumeStream(stream);
      } catch (streamErr) {
        if (clientDisconnected) {
          res.end();
          return;
        }
        // If stream failed before producing any visible text, transparently retry on a fallback model
        if (fullText.length === 0 && isQuotaOrPaidTierError(streamErr)) {
          const midFallbackCandidates = ['gemini-3.5-flash-lite', 'gemini-3-flash-preview', 'gemini-3.1-flash-lite'].filter(
            (c) => c !== effectiveModel,
          );
          let recoveredMid = false;
          let lastMidErr: unknown = streamErr;
          for (const candidate of midFallbackCandidates) {
            if (clientDisconnected) break;
            try {
              const fbStream = await openStreamWithParams({
                model: candidate,
                input: turnInput,
                system_instruction: enhanceSystemInstructionForProfile(fullSystemInstruction, model),
                stream: true,
                store: false,
                generation_config: { thinking_level: resolveFallbackThinkingLevel(model, mode) },
              });
              effectiveModel = candidate;
              fullThinking = '';
              collectedSteps.length = 0;
              await consumeStream(fbStream);
              recoveredMid = true;
              break;
            } catch (midErr) {
              lastMidErr = midErr;
            }
          }
          if (!recoveredMid && !clientDisconnected) {
            throw lastMidErr;
          }
        } else {
          throw streamErr;
        }
      }

      if (clientDisconnected) {
        res.end();
        return;
      }

      const rawCitations = extractCitationsFromSteps(collectedSteps);
      const citations = rawCitations.length > 0 ? rawCitations : freeMapCitations;
      const completionTokens = estimateTokens(fullText + fullThinking);
      const latencyMs = Date.now() - startTime;

      let assistantMsgId: number | null = null;
      if (dbUserId && activeConversationId && saveHistory && fullText) {
        const savedAsst = await saveMessage({
          conversationId: activeConversationId,
          role: 'assistant',
          content: fullText,
          thinking: fullThinking || null,
          model: effectiveModel,
          mode,
          citations: citations.length > 0 ? citations : null,
          promptTokens,
          completionTokens,
        });
        assistantMsgId = savedAsst.id;
        void computeEmbeddingSafe(fullText).then((emb) => {
          if (emb && assistantMsgId) void updateMessageEmbedding(assistantMsgId, emb);
        });
      }

      void logUsage({
        userId: dbUserId,
        conversationId: activeConversationId,
        model: effectiveModel,
        mode,
        promptTokens,
        completionTokens,
        latencyMs,
        status: 'ok',
      });

      writeEvent({
        type: 'done',
        conversationId: activeConversationId,
        messageId: assistantMsgId,
        model: effectiveModel,
        citations,
        usage: { promptTokens, completionTokens, latencyMs },
      });
      res.end();
    } catch (err) {
      if (clientDisconnected) {
        res.end();
        return;
      }
      const formatted = formatGeminiError(err);
      void logUsage({
        userId: dbUserId,
        conversationId: activeConversationId,
        model,
        mode,
        promptTokens: estimateTokens(promptText),
        completionTokens: 0,
        latencyMs: Date.now() - startTime,
        status: 'error',
        errorMessage: formatted.message,
      });
      writeEvent({ type: 'error', status: formatted.status, error: formatted.message });
      res.end();
    }
  });

  // Free-tier Image Redesign & Vector Graphic Generation (uses fast verified gemini-3-flash-preview with flash-lite fallback)
  app.post('/api/chat/image-design', optionalAuth, rateLimit(20), async (req: AuthRequest, res: Response) => {
    const startTime = Date.now();
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    const imageDataBase64 =
      typeof req.body?.imageDataBase64 === 'string' && req.body.imageDataBase64.length > 0
        ? req.body.imageDataBase64
        : null;
    const mimeType =
      typeof req.body?.mimeType === 'string' && req.body.mimeType.startsWith('image/')
        ? req.body.mimeType
        : 'image/png';
    const requestedAction =
      req.body?.action === 'edit_photo' && imageDataBase64 ? 'edit_photo' : 'vector_design';

    if (!prompt && !imageDataBase64) {
      res.status(400).json({ error: 'Please describe the image or design you want to create or edit.' });
      return;
    }

    let lastImageModel = 'gemini-3-flash-preview';
    try {
      if (requestedAction === 'edit_photo' && imageDataBase64) {
        const schema = {
          type: 'object',
          properties: {
            summary: { type: 'string' },
            brightness: { type: 'number' },
            contrast: { type: 'number' },
            saturation: { type: 'number' },
            grayscale: { type: 'number' },
            sepia: { type: 'number' },
            hueRotate: { type: 'number' },
            blur: { type: 'number' },
            vignette: { type: 'number' },
            tintColor: { type: 'string' },
            tintOpacity: { type: 'number' },
            borderRadius: { type: 'number' },
            framePadding: { type: 'number' },
            backgroundColor: { type: 'string' },
            gradientFrom: { type: 'string' },
            gradientTo: { type: 'string' },
            headline: { type: 'string' },
            subheadline: { type: 'string' },
            badge: { type: 'string' },
            textColor: { type: 'string' },
            textPosition: { type: 'string' },
            flipHorizontal: { type: 'boolean' },
            rotation: { type: 'integer' },
          },
          required: ['summary'],
        };

        const photoSystemPrompt =
          'You are an expert photo retoucher and graphic art director. Inspect the uploaded image and return ONLY a JSON object with concrete canvas edit parameters that genuinely fulfill the user redesign request. Use tasteful, realistic values: brightness (0.5-1.5, neutral 1), contrast (0.6-1.6, neutral 1), saturation (0-1.9, neutral 1), grayscale (0-1), sepia (0-1), hueRotate (-180..180), blur (0-8), vignette (0-0.7), tintColor/backgroundColor/gradientFrom/gradientTo/textColor as 6-digit hex strings, tintOpacity (0-0.45), borderRadius (0-40), framePadding (0-80), textPosition ("top" | "center" | "bottom" | "none"), rotation (0 | 90 | 180 | 270), flipHorizontal (boolean). Leave headline/subheadline/badge empty and textPosition "none" unless the user asks for text, a poster, cover, card, banner, or redesign layout.';
        const photoModels = ['gemini-3-flash-preview', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
        let usedModel = photoModels[0];
        let interaction: unknown;
        let lastPhotoErr: unknown = null;
        for (const candidate of photoModels) {
          usedModel = candidate;
          lastImageModel = candidate;
          try {
            interaction = await (ai.interactions.create as unknown as (
              p: Record<string, unknown>,
              opts?: { maxRetries?: number; timeout?: number },
            ) => Promise<unknown>)(
              {
                model: candidate,
                system_instruction: photoSystemPrompt,
                input: [
                  { type: 'image', mime_type: mimeType, data: imageDataBase64 },
                  { type: 'text', text: prompt || 'Enhance and redesign this image cleanly with balanced lighting and framing.' },
                ],
                response_format: {
                  type: 'text',
                  mime_type: 'application/json',
                  schema,
                },
                store: false,
              },
              { maxRetries: 0, timeout: 22000 },
            );
            lastPhotoErr = null;
            break;
          } catch (err) {
            lastPhotoErr = err;
            if (!isQuotaOrPaidTierError(err)) throw err;
          }
        }
        if (lastPhotoErr || !interaction) {
          throw lastPhotoErr || new Error('Unable to generate photo edits right now.');
        }

        const rawText = (((interaction as unknown as { output_text?: string }).output_text) || '{}').trim();
        let parsed: Record<string, unknown> = {};
        try {
          parsed = JSON.parse(rawText);
        } catch {
          const match = rawText.match(/\{[\s\S]*\}/);
          if (match) {
            try {
              parsed = JSON.parse(match[0]);
            } catch {
              parsed = {};
            }
          }
        }

        const summary =
          typeof parsed.summary === 'string' && parsed.summary.trim()
            ? parsed.summary.trim()
            : 'Applied your requested redesign directly to the uploaded image.';
        const edits = normalizeEditRecipe(parsed);

        void logUsage({
          model: usedModel,
          mode: 'image:edit_photo',
          promptTokens: estimateTokens(prompt),
          completionTokens: estimateTokens(rawText),
          latencyMs: Date.now() - startTime,
          status: 'ok',
        });

        res.json({
          action: 'edit_photo',
          summary,
          edits,
          model: usedModel,
        });
        return;
      }

      // Vector SVG graphic generation / redesign (free-tier gemini-3-flash-preview with flash-lite fallback)
      const contentBlocks: Array<Record<string, unknown>> = [];
      if (imageDataBase64) {
        contentBlocks.push({ type: 'image', mime_type: mimeType, data: imageDataBase64 });
      }
      contentBlocks.push({
        type: 'text',
        text: imageDataBase64
          ? `Redesign this uploaded image into a clean, modern, high-craft standalone SVG graphic based on the user request:\n${prompt || 'Clean modern vector redesign with harmonious palette and balanced typography.'}`
          : `Create a high-craft, visually rich standalone SVG graphic for this request:\n${prompt}`,
      });

      const svgSystemPrompt =
        'You are an award-winning vector illustrator and graphic designer. Output a complete, valid, self-contained <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 768">...</svg> artwork. Use rich <defs> linear/radial gradients, layered geometric and organic paths, soft drop-shadow/blur filters, crisp typography (system-ui, sans-serif), generous margins, and harmonious color palettes. Do NOT include <script>, <foreignObject>, external links, or external images. After the closing </svg>, write one concise sentence summarizing the design.';

      const svgModels = ['gemini-3-flash-preview', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
      let usedSvgModel = svgModels[0];
      let rawOutput = '';
      let cleanSvg = '';
      let lastSvgErr: unknown = null;

      for (const candidate of svgModels) {
        usedSvgModel = candidate;
        lastImageModel = candidate;
        try {
          const params: Record<string, unknown> = {
            model: candidate,
            system_instruction: svgSystemPrompt,
            input: contentBlocks,
            store: false,
          };
          if (candidate !== 'gemini-3-flash-preview') {
            params.generation_config = { thinking_level: 'minimal' };
          }
          const interaction = await (ai.interactions.create as unknown as (
            p: Record<string, unknown>,
            opts?: { maxRetries?: number; timeout?: number },
          ) => Promise<unknown>)(params, { maxRetries: 0, timeout: 30000 });

          const candidateText = ((interaction as unknown as { output_text?: string }).output_text) || '';
          const candidateRawSvg = extractSvgFromText(candidateText);
          const candidateCleanSvg = candidateRawSvg ? sanitizeSvg(candidateRawSvg) : '';
          if (candidateCleanSvg) {
            rawOutput = candidateText;
            cleanSvg = candidateCleanSvg;
            lastSvgErr = null;
            break;
          }
          lastSvgErr = new Error('The model did not return valid SVG artwork.');
        } catch (err) {
          lastSvgErr = err;
          if (!isQuotaOrPaidTierError(err)) throw err;
        }
      }

      if (!cleanSvg) {
        if (lastSvgErr && isQuotaOrPaidTierError(lastSvgErr)) {
          throw lastSvgErr;
        }
        res.status(502).json({ error: 'The model did not return valid SVG artwork. Try describing the composition clearly.' });
        return;
      }

      const summary = rawOutput
        .replace(/```(?:svg|xml|html)?[\s\S]*?```/gi, '')
        .replace(/<svg[\s\S]*?<\/svg>/gi, '')
        .trim()
        .slice(0, 400) || 'Created a scalable vector graphic ready to download as SVG or high-resolution PNG.';

      const dims = parseSvgDimensions(cleanSvg);

      void logUsage({
        model: usedSvgModel,
        mode: 'image:vector_design',
        promptTokens: estimateTokens(prompt),
        completionTokens: estimateTokens(rawOutput),
        latencyMs: Date.now() - startTime,
        status: 'ok',
      });

      res.json({
        action: 'vector_design',
        summary,
        svg: cleanSvg,
        width: dims.width,
        height: dims.height,
        model: usedSvgModel,
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      void logUsage({
        model: lastImageModel,
        mode: `image:${requestedAction}`,
        promptTokens: estimateTokens(prompt),
        completionTokens: 0,
        latencyMs: Date.now() - startTime,
        status: 'error',
        errorMessage: formatted.message,
      });
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Autonomous Deep Research Agents (deep-research-preview-04-2026 & deep-research-max-preview-04-2026)
  app.post('/api/research/start', optionalAuth, rateLimit(10), async (req: AuthRequest, res: Response) => {
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    const structure = typeof req.body?.structure === 'string' ? req.body.structure.trim() : '';
    const requestedAgent = typeof req.body?.agent === 'string' ? req.body.agent.trim() : '';
    const agent = ALLOWED_RESEARCH_AGENTS.has(requestedAgent)
      ? requestedAgent
      : 'deep-research-preview-04-2026';
    if (!prompt) {
      res.status(400).json({ error: 'Research topic is required.' });
      return;
    }

    try {
      const fullInput = structure ? `${prompt}\n\nReport Structure:\n${structure}` : prompt;
      const interaction = await ai.interactions.create({
        agent,
        input: fullInput,
        background: true,
        agent_config: {
          type: 'deep-research',
          thinking_summaries: 'auto',
          visualization: 'auto',
        },
      } as unknown as Parameters<typeof ai.interactions.create>[0]);

      const interactionId = String((interaction as unknown as Record<string, unknown>).id || '');
      if (interactionId) {
        researchOwners.set(interactionId, req.user?.uid || 'anon');
      }
      res.json({
        interactionId,
        agent,
        status: (interaction as unknown as Record<string, unknown>).status || 'in_progress',
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.get('/api/research/:interactionId', optionalAuth, async (req: AuthRequest, res: Response) => {
    const { interactionId } = req.params;
    const owner = researchOwners.get(interactionId);
    if (!owner) {
      res.status(404).json({ error: 'Research session not found.' });
      return;
    }
    if (owner !== 'anon' && owner !== req.user?.uid) {
      res.status(403).json({ error: 'Access denied to this research session.' });
      return;
    }
    const safeImageMimes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
    try {
      const result = (await ai.interactions.get(interactionId)) as unknown as Record<string, unknown>;
      const steps = Array.isArray(result.steps) ? result.steps : [];
      let reportText = '';
      const thoughts: string[] = [];
      const images: string[] = [];

      for (const rawStep of steps) {
        const step = rawStep as Record<string, unknown>;
        if (step.type === 'model_output' && Array.isArray(step.content)) {
          for (const item of step.content) {
            const c = item as Record<string, unknown>;
            if (c.type === 'text' && typeof c.text === 'string') {
              reportText += c.text;
            } else if (c.type === 'image' && typeof c.data === 'string') {
              const rawMime = typeof c.mime_type === 'string' ? c.mime_type.toLowerCase() : 'image/png';
              const safeMime = safeImageMimes.has(rawMime) ? rawMime : 'image/png';
              images.push(`data:${safeMime};base64,${c.data}`);
            }
          }
        } else if (step.type === 'thought' && Array.isArray(step.summary)) {
          const text = step.summary
            .filter((s) => (s as Record<string, unknown>)?.type === 'text')
            .map((s) => String((s as Record<string, unknown>).text || ''))
            .join('');
          if (text.trim()) thoughts.push(text.trim());
        }
      }

      const citations = extractCitationsFromSteps(steps);
      res.json({
        interactionId,
        status: result.status,
        reportText,
        thoughts,
        images,
        citations,
        error: result.error || null,
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Hybrid Semantic + Instant Keyword Search (fast, accurate, zero-error fallback)
  app.post('/api/search/semantic', requireAuth, rateLimit(30), async (req: AuthRequest, res: Response) => {
    const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
    if (!query) {
      res.status(400).json({ error: 'Search query is required.' });
      return;
    }

    try {
      const dbUser = await getOrCreateUser({ uid: req.user!.uid, email: req.user!.email || '' });
      const [candidates, keywordMatches] = await Promise.all([
        getMessagesForSemanticSearch(dbUser.id),
        searchMessagesKeyword(dbUser.id, query),
      ]);

      if (candidates.length === 0 && keywordMatches.length === 0) {
        res.json({ results: [], mode: 'hybrid' });
        return;
      }

      const queryEmbedding = await computeEmbeddingSafe(query);
      if (queryEmbedding) {
        // Compute missing embeddings for up to 12 most recent messages in background/inline
        const missing = candidates
          .filter((c) => !Array.isArray(c.embedding) || c.embedding.length === 0)
          .slice(0, 12);
        if (missing.length > 0) {
          try {
            const batchRes = await ai.models.embedContent({
              model: 'gemini-embedding-2',
              contents: missing.map((m) => m.content.slice(0, 2000)),
            });
            batchRes.embeddings?.forEach((emb, idx) => {
              if (Array.isArray(emb?.values) && emb.values.length > 0) {
                missing[idx].embedding = emb.values;
                void updateMessageEmbedding(missing[idx].id, emb.values);
              }
            });
          } catch (err) {
            console.error('Batch embedding backfill skipped:', err instanceof Error ? err.message : err);
          }
        }
      }

      const resultMap = new Map<
        number,
        {
          id: number;
          conversationId: number;
          conversationTitle: string;
          role: string;
          snippet: string;
          score: number;
          createdAt: Date;
        }
      >();

      // Score semantic embedding matches when available
      if (queryEmbedding) {
        for (const c of candidates) {
          if (Array.isArray(c.embedding) && c.embedding.length > 0) {
            resultMap.set(c.id, {
              id: c.id,
              conversationId: c.conversationId,
              conversationTitle: c.conversationTitle,
              role: c.role,
              snippet: c.content.slice(0, 220),
              score: Number(cosineSimilarity(queryEmbedding, c.embedding as number[]).toFixed(4)),
              createdAt: c.createdAt,
            });
          }
        }
      }

      // Boost/include exact PostgreSQL keyword matches so results are always fast & accurate
      for (const m of keywordMatches) {
        const existing = resultMap.get(m.id);
        if (existing) {
          existing.score = Math.min(1, Number((existing.score + 0.18).toFixed(4)));
        } else {
          resultMap.set(m.id, {
            id: m.id,
            conversationId: m.conversationId,
            conversationTitle: m.conversationTitle,
            role: m.role,
            snippet: m.content.slice(0, 220),
            score: 0.78,
            createdAt: m.createdAt,
          });
        }
      }

      const ranked = Array.from(resultMap.values())
        .sort((a, b) => b.score - a.score)
        .slice(0, 12);

      res.json({ results: ranked, mode: queryEmbedding ? 'hybrid' : 'keyword' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Search could not complete right now.';
      res.status(500).json({ error: msg });
    }
  });

  // Google Workspace Export: Create Google Doc using forwarded user OAuth token
  app.post('/api/workspace/export-doc', async (req: Request, res: Response) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Please sign in with Google Docs permission to export.' });
      return;
    }
    const title = typeof req.body?.title === 'string' && req.body.title.trim()
      ? req.body.title.trim().slice(0, 120)
      : 'Aetheris AI Conversation';
    const content = typeof req.body?.content === 'string' ? req.body.content : '';
    if (!content.trim()) {
      res.status(400).json({ error: 'Document content is empty.' });
      return;
    }

    try {
      const createRes = await fetch('https://docs.googleapis.com/v1/documents', {
        method: 'POST',
        headers: {
          Authorization: authHeader,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ title }),
      });

      if (!createRes.ok) {
        const errText = await createRes.text();
        res.status(createRes.status).json({
          error: `Google Docs export failed (${createRes.status}). Please re-authenticate with Google.`,
          details: errText.slice(0, 240),
        });
        return;
      }

      const docData = (await createRes.json()) as { documentId: string; title: string };
      const safeDocId = encodeURIComponent(docData.documentId);
      const batchRes = await fetch(
        `https://docs.googleapis.com/v1/documents/${safeDocId}:batchUpdate`,
        {
          method: 'POST',
          headers: {
            Authorization: authHeader,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            requests: [
              {
                insertText: {
                  location: { index: 1 },
                  text: content.slice(0, 90000),
                },
              },
            ],
          }),
        },
      );

      if (!batchRes.ok) {
        res.status(batchRes.status).json({ error: 'Document created, but populating content failed.' });
        return;
      }

      res.json({
        documentId: docData.documentId,
        title: docData.title,
        url: `https://docs.google.com/document/d/${safeDocId}/edit`,
      });
    } catch (err) {
      console.error('Google Docs export error:', err);
      res.status(500).json({ error: 'Unable to reach Google Docs API.' });
    }
  });

  // Google Workspace Export: Create Google Slides Presentation
  app.post('/api/workspace/export-slides', async (req: Request, res: Response) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Please sign in with Google Slides permission to export.' });
      return;
    }
    const title = typeof req.body?.title === 'string' && req.body.title.trim()
      ? req.body.title.trim().slice(0, 120)
      : 'Aetheris AI Presentation';
    const slidesInput = Array.isArray(req.body?.slides) ? req.body.slides.slice(0, 10) : [];
    if (slidesInput.length === 0) {
      res.status(400).json({ error: 'No slide content provided.' });
      return;
    }

    try {
      const createRes = await fetch('https://slides.googleapis.com/v1/presentations', {
        method: 'POST',
        headers: {
          Authorization: authHeader,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ title }),
      });

      if (!createRes.ok) {
        res.status(createRes.status).json({
          error: `Google Slides export failed (${createRes.status}). Please re-authenticate with Google.`,
        });
        return;
      }

      const pres = (await createRes.json()) as {
        presentationId: string;
        slides?: Array<{ objectId: string; pageElements?: Array<{ objectId: string; shape?: { placeholder?: { type?: string } } }> }>;
      };

      const requests: Array<Record<string, unknown>> = [];
      slidesInput.forEach((s: { heading?: string; body?: string }, idx: number) => {
        const slideId = `aetheris_slide_${idx}`;
        const titleId = `aetheris_title_${idx}`;
        const bodyId = `aetheris_body_${idx}`;

        requests.push({
          createSlide: {
            objectId: slideId,
            insertionIndex: idx + 1,
            slideLayoutReference: { predefinedLayout: 'TITLE_AND_BODY' },
            placeholderIdMappings: [
              { layoutPlaceholder: { type: 'TITLE' }, objectId: titleId },
              { layoutPlaceholder: { type: 'BODY' }, objectId: bodyId },
            ],
          },
        });
        if (s.heading) {
          requests.push({
            insertText: { objectId: titleId, text: String(s.heading).slice(0, 120) },
          });
        }
        if (s.body) {
          requests.push({
            insertText: { objectId: bodyId, text: String(s.body).slice(0, 900) },
          });
        }
      });

      const safePresId = encodeURIComponent(pres.presentationId);
      if (requests.length > 0) {
        await fetch(
          `https://slides.googleapis.com/v1/presentations/${safePresId}:batchUpdate`,
          {
            method: 'POST',
            headers: {
              Authorization: authHeader,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ requests }),
          },
        );
      }

      res.json({
        presentationId: pres.presentationId,
        title,
        url: `https://docs.google.com/presentation/d/${safePresId}/edit`,
      });
    } catch (err) {
      console.error('Google Slides export error:', err);
      res.status(500).json({ error: 'Unable to reach Google Slides API.' });
    }
  });

  // Protected Admin Dashboard routes
  app.get('/api/admin/overview', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
    try {
      const overview = await getAdminOverview();
      res.json(overview);
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load admin overview' });
    }
  });

  app.patch('/api/admin/models/:modelId', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const updated = await updateModelConfig(req.params.modelId, req.body || {});
      if (!updated) {
        res.status(404).json({ error: 'Model configuration not found' });
        return;
      }
      res.json({ model: updated });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to update model' });
    }
  });

  app.patch('/api/admin/users/:userId', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const userId = Number(req.params.userId);
      if (!Number.isInteger(userId)) {
        res.status(400).json({ error: 'Invalid user ID' });
        return;
      }
      const updated = await adminUpdateUser(userId, req.body || {});
      if (!updated) {
        res.status(404).json({ error: 'User not found' });
        return;
      }
      res.json({ user: updated });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to update user' });
    }
  });

  app.delete('/api/admin/errors', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const scope = req.query.scope === 'all' ? 'all' : 'retired';
      const deletedCount = await clearErrorLogs(scope);
      res.json({ ok: true, deletedCount, scope });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to clear error logs' });
    }
  });

  // Helpers for strict server-side UPI & proof screenshot validation
  const isValidUpiHandle = (val: string) => /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9]{2,32}$/.test(val);
  const isValidUtrNumber = (val: string) => /^\d{12}$/.test(val);
  const isValidRasterDataUrl = (val: string, maxChars = 2_200_000) => {
    if (!val || val.length > maxChars) return false;
    return /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(val);
  };
  const billingGatewayMode: 'razorpay' | 'upi_manual' = HAS_LIVE_RAZORPAY ? 'razorpay' : 'upi_manual';

  // Admin UPI Payment Settings & Verification Review Queue
  app.get('/api/admin/upi-settings', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
    try {
      const upiConfig = await getUpiPaymentSettings();
      res.json({ upiConfig });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load UPI settings.' });
    }
  });

  app.put('/api/admin/upi-settings', requireAuth, requireAdmin, rateLimit(20), async (req: AuthRequest, res: Response) => {
    try {
      const upiId = typeof req.body?.upiId === 'string' ? req.body.upiId.trim() : '';
      const payeeName = typeof req.body?.payeeName === 'string' ? req.body.payeeName.trim().slice(0, 80) : 'Aetheris AI';
      const instructions = typeof req.body?.instructions === 'string' ? req.body.instructions.trim().slice(0, 280) : '';
      const rawQr = typeof req.body?.merchantQrDataUrl === 'string' ? req.body.merchantQrDataUrl.trim() : '';

      if (upiId && !isValidUpiHandle(upiId)) {
        res.status(400).json({ error: 'Enter a valid UPI ID (for example: yourname@okaxis or yourname@ybl).' });
        return;
      }
      if (!upiId && !rawQr) {
        res.status(400).json({ error: 'Please provide your UPI ID or upload a merchant QR code image.' });
        return;
      }
      let merchantQrDataUrl: string | null = null;
      if (rawQr) {
        if (!isValidRasterDataUrl(rawQr)) {
          res.status(400).json({ error: 'Merchant QR must be a valid PNG, JPG, or WebP image under 1.5 MB.' });
          return;
        }
        merchantQrDataUrl = rawQr;
      }

      const saved = await upsertUpiPaymentSettings({
        upiId,
        payeeName: payeeName || 'Aetheris AI',
        merchantQrDataUrl,
        instructions,
        updatedBy: req.user?.email || 'admin',
      });
      res.json({ ok: true, upiConfig: saved });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to save UPI settings.' });
    }
  });

  app.get('/api/admin/payment-orders', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const status = typeof req.query.status === 'string' ? req.query.status : 'all';
      const search = typeof req.query.search === 'string' ? req.query.search : '';
      const orders = await listAdminPaymentOrders(status, search);
      res.json({ orders });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load payment orders.' });
    }
  });

  app.post('/api/admin/payment-orders/:id/review', requireAuth, requireAdmin, rateLimit(30), async (req: AuthRequest, res: Response) => {
    try {
      const orderId = Number(req.params.id);
      if (!Number.isInteger(orderId) || orderId <= 0) {
        res.status(400).json({ error: 'Invalid payment order ID.' });
        return;
      }
      const decision = req.body?.decision === 'approve' ? 'approve' : req.body?.decision === 'reject' ? 'reject' : null;
      if (!decision) {
        res.status(400).json({ error: 'Decision must be either approve or reject.' });
        return;
      }
      const reviewNotes = typeof req.body?.reviewNotes === 'string' ? req.body.reviewNotes.trim().slice(0, 280) : '';
      const receiptNumber = `RCP-AETH-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

      const result = await reviewAdminPaymentOrder({
        orderId,
        decision,
        reviewerEmail: req.user?.email || 'admin',
        reviewNotes,
        receiptNumber,
      });
      if (!result) {
        res.status(404).json({ error: 'Payment order not found.' });
        return;
      }
      res.json({ ok: true, ...result });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to review payment order.' });
    }
  });

  // Subscription Plans & Billing (Plus ₹150/mo, Pro ₹450/mo — Owner UPI ID + QR + UTR Verification or Live Razorpay)
  app.get('/api/billing/plans', async (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const upiConfig = await getUpiPaymentSettings();
    res.json({
      plans: [SUBSCRIPTION_PLANS.free, SUBSCRIPTION_PLANS.plus, SUBSCRIPTION_PLANS.pro],
      gatewayMode: billingGatewayMode,
      upiConfig: {
        upiId: upiConfig.upiId,
        payeeName: upiConfig.payeeName,
        merchantQrDataUrl: upiConfig.merchantQrDataUrl,
        instructions: upiConfig.instructions,
        configured: upiConfig.configured,
        updatedAt: upiConfig.updatedAt,
      },
      currency: 'INR',
      ...(HAS_LIVE_RAZORPAY ? { razorpayKeyId: RAZORPAY_KEY_ID } : {}),
    });
  });

  app.get('/api/billing/subscription', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const dbUser = await getOrCreateUser({
        uid: req.user!.uid,
        email: req.user!.email || '',
        displayName: req.user!.name || '',
        photoUrl: req.user!.picture || '',
      });
      const [subscription, orders, upiConfig] = await Promise.all([
        getUserSubscription(dbUser.id),
        listUserPaymentOrders(dbUser.id),
        getUpiPaymentSettings(),
      ]);
      res.json({
        subscription: {
          ...subscription,
          gatewayMode: billingGatewayMode,
        },
        orders,
        upiConfig: {
          upiId: upiConfig.upiId,
          payeeName: upiConfig.payeeName,
          merchantQrDataUrl: upiConfig.merchantQrDataUrl,
          instructions: upiConfig.instructions,
          configured: upiConfig.configured,
          updatedAt: upiConfig.updatedAt,
        },
        gatewayMode: billingGatewayMode,
        ...(HAS_LIVE_RAZORPAY ? { razorpayKeyId: RAZORPAY_KEY_ID } : {}),
      });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load subscription.' });
    }
  });

  app.post('/api/billing/orders', requireAuth, rateLimit(15), async (req: AuthRequest, res: Response) => {
    try {
      const plan = req.body?.plan === 'pro' ? 'pro' : req.body?.plan === 'plus' ? 'plus' : null;
      if (!plan) {
        res.status(400).json({ error: 'Please select either the Plus (₹150) or Pro (₹450) plan.' });
        return;
      }
      const dbUser = await getOrCreateUser({
        uid: req.user!.uid,
        email: req.user!.email || '',
        displayName: req.user!.name || '',
        photoUrl: req.user!.picture || '',
      });

      const serverAmountInr = SUBSCRIPTION_PLANS[plan].priceInr;
      const orderCode = `ORD-AETH-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const nonce = crypto.randomBytes(16).toString('hex');
      const verificationHash = signVerificationToken(orderCode, nonce);

      let gatewayOrderId: string | null = null;
      const gateway: 'razorpay' | 'upi_manual' = HAS_LIVE_RAZORPAY ? 'razorpay' : 'upi_manual';
      const paymentMethod = HAS_LIVE_RAZORPAY ? 'razorpay' : 'upi';

      if (HAS_LIVE_RAZORPAY) {
        const basicAuth = Buffer.from(`${RAZORPAY_KEY_ID}:${RAZORPAY_KEY_SECRET}`).toString('base64');
        const rzRes = await fetch('https://api.razorpay.com/v1/orders', {
          method: 'POST',
          headers: {
            Authorization: `Basic ${basicAuth}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            amount: serverAmountInr * 100,
            currency: 'INR',
            receipt: orderCode,
            notes: { plan, userId: String(dbUser.id) },
          }),
        });
        if (!rzRes.ok) {
          res.status(502).json({ error: 'Unable to create Razorpay order right now. Please try again.' });
          return;
        }
        const rzOrder = (await rzRes.json()) as { id?: string };
        gatewayOrderId = rzOrder.id || null;
      }

      const [order, upiConfig] = await Promise.all([
        createPaymentOrderRecord({
          orderCode,
          userId: dbUser.id,
          plan,
          paymentMethod,
          gateway,
          gatewayOrderId,
          verificationHash,
          metadata: { userEmail: dbUser.email },
        }),
        getUpiPaymentSettings(),
      ]);

      res.status(201).json({
        order,
        verificationToken: nonce,
        gatewayMode: gateway,
        amountInr: serverAmountInr,
        currency: 'INR',
        upiConfig: {
          upiId: upiConfig.upiId,
          payeeName: upiConfig.payeeName,
          merchantQrDataUrl: upiConfig.merchantQrDataUrl,
          instructions: upiConfig.instructions,
          configured: upiConfig.configured,
          updatedAt: upiConfig.updatedAt,
        },
        ...(HAS_LIVE_RAZORPAY ? { razorpayKeyId: RAZORPAY_KEY_ID, razorpayOrderId: gatewayOrderId } : {}),
      });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Could not start checkout.' });
    }
  });

  // Submit 12-digit UTR & payment screenshot for Admin verification (never auto-unlocks subscription!)
  app.post('/api/billing/upi-submit', requireAuth, rateLimit(15), async (req: AuthRequest, res: Response) => {
    try {
      const orderCode = typeof req.body?.orderCode === 'string' ? req.body.orderCode.trim() : '';
      const verificationToken =
        typeof req.body?.verificationToken === 'string' ? req.body.verificationToken.trim() : '';
      const utrRaw = typeof req.body?.utrNumber === 'string' ? req.body.utrNumber.replace(/\D/g, '') : '';
      const payerUpiId = typeof req.body?.payerUpiId === 'string' ? req.body.payerUpiId.trim() : '';
      const proofImageData = typeof req.body?.proofImageData === 'string' ? req.body.proofImageData.trim() : '';

      if (!orderCode) {
        res.status(400).json({ error: 'Order code is required.' });
        return;
      }
      if (!isValidUtrNumber(utrRaw)) {
        res.status(400).json({ error: 'Please enter a valid 12-digit UTR / Transaction Reference number.' });
        return;
      }
      if (payerUpiId && !isValidUpiHandle(payerUpiId)) {
        res.status(400).json({ error: 'Sender UPI ID format looks invalid (e.g., name@okaxis).' });
        return;
      }
      if (!isValidRasterDataUrl(proofImageData)) {
        res.status(400).json({ error: 'Please attach a valid payment screenshot (PNG, JPG, or WebP under 1.5 MB).' });
        return;
      }

      const dbUser = await getOrCreateUser({
        uid: req.user!.uid,
        email: req.user!.email || '',
        displayName: req.user!.name || '',
        photoUrl: req.user!.picture || '',
      });

      const order = await getPaymentOrderForUser(dbUser.id, orderCode);
      if (!order) {
        res.status(404).json({ error: 'Order not found for your account.' });
        return;
      }
      if (order.status === 'paid') {
        res.status(409).json({ error: 'This order has already been verified and paid.' });
        return;
      }

      // Allow resubmitting a rejected order without forcing a new orderCode; require valid HMAC token otherwise
      if (order.status !== 'rejected') {
        const expectedHash = signVerificationToken(order.orderCode, verificationToken);
        if (!verificationToken || !order.verificationHash || !safeCompareHex(expectedHash, order.verificationHash)) {
          res.status(403).json({ error: 'Checkout session expired. Please start a fresh order.' });
          return;
        }
      }

      const updated = await submitUpiPaymentProof({
        orderId: order.id,
        userId: dbUser.id,
        utrNumber: utrRaw,
        payerUpiId: payerUpiId || undefined,
        proofImageData,
      });

      res.status(200).json({
        ok: true,
        order: updated,
        message: 'Payment proof submitted! Your plan will unlock right after the administrator verifies your UTR and screenshot.',
      });
    } catch (error) {
      const statusCode =
        error && typeof error === 'object' && 'statusCode' in error
          ? Number((error as { statusCode?: number }).statusCode) || 500
          : 500;
      res.status(statusCode).json({
        error: error instanceof Error ? error.message : 'Could not submit payment proof.',
      });
    }
  });

  app.post('/api/billing/verify', requireAuth, rateLimit(20), async (req: AuthRequest, res: Response) => {
    try {
      const orderCode = typeof req.body?.orderCode === 'string' ? req.body.orderCode.trim() : '';
      if (!orderCode) {
        res.status(400).json({ error: 'Order code is required.' });
        return;
      }

      const dbUser = await getOrCreateUser({
        uid: req.user!.uid,
        email: req.user!.email || '',
        displayName: req.user!.name || '',
        photoUrl: req.user!.picture || '',
      });

      const order = await getPaymentOrderForUser(dbUser.id, orderCode);
      if (!order) {
        res.status(404).json({ error: 'Order not found for your account.' });
        return;
      }
      if (order.status === 'paid') {
        const sub = await getUserSubscription(dbUser.id);
        res.json({ ok: true, alreadyPaid: true, order, subscription: sub });
        return;
      }

      if (order.gateway === 'razorpay' && HAS_LIVE_RAZORPAY) {
        const rzOrderId = typeof req.body?.razorpayOrderId === 'string' ? req.body.razorpayOrderId.trim() : '';
        const rzPaymentId = typeof req.body?.razorpayPaymentId === 'string' ? req.body.razorpayPaymentId.trim() : '';
        const rzSignature = typeof req.body?.razorpaySignature === 'string' ? req.body.razorpaySignature.trim() : '';
        if (!rzOrderId || !rzPaymentId || !rzSignature || rzOrderId !== order.gatewayOrderId) {
          res.status(400).json({ error: 'Invalid Razorpay payment confirmation.' });
          return;
        }
        const expectedSig = crypto
          .createHmac('sha256', RAZORPAY_KEY_SECRET)
          .update(`${rzOrderId}|${rzPaymentId}`)
          .digest('hex');
        if (!safeCompareHex(expectedSig, rzSignature)) {
          res.status(400).json({ error: 'Payment signature verification failed.' });
          return;
        }
        const plan = order.plan === 'pro' ? 'pro' : 'plus';
        const receiptNumber = `RCP-AETH-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
        const activated = await markOrderPaidAndActivateSubscription({
          orderId: order.id,
          userId: dbUser.id,
          plan,
          paymentMethod: 'razorpay',
          paymentReference: rzPaymentId,
          gatewayPaymentId: rzPaymentId,
          receiptNumber,
        });
        res.json({
          ok: true,
          order: activated.order,
          subscription: {
            ...activated.subscription,
            gatewayMode: 'razorpay',
          },
        });
        return;
      }

      // Prevent bypassing manual UPI verification by calling the legacy verify endpoint directly
      res.status(400).json({
        error: 'UPI payments require submitting your 12-digit UTR number and payment screenshot for administrator verification.',
      });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Payment verification failed.' });
    }
  });

  app.post('/api/billing/cancel', requireAuth, rateLimit(10), async (req: AuthRequest, res: Response) => {
    try {
      const dbUser = await getOrCreateUser({
        uid: req.user!.uid,
        email: req.user!.email || '',
      });
      const subscription = await cancelUserSubscription(dbUser.id);
      res.json({
        ok: true,
        subscription: {
          ...subscription,
          gatewayMode: billingGatewayMode,
        },
      });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Could not cancel subscription.' });
    }
  });

  // Google Search Console HTML site verification (must run before SPA fallback)
  app.get('/google51237cb3bccd377a.html', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.type('text/html; charset=utf-8').send('google-site-verification: google51237cb3bccd377a.html');
  });

  // Frontend serving (Vite middleware in dev, dist/ in prod)
  if (!isProduction) {
    const enableHmr = process.env.ENABLE_HMR === 'true';
    if (!enableHmr) {
      process.env.DISABLE_HMR = 'true';
    }
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ...(enableHmr ? {} : { hmr: false, ws: false }),
      },
      appType: 'spa',
    });
    if (!enableHmr) {
      app.get('/@vite/client', async (_req: Request, res: Response, next: NextFunction) => {
        try {
          const transformed = await vite.transformRequest('/@vite/client');
          if (!transformed?.code) {
            next();
            return;
          }
          const patched = transformed.code.replace(
            'await wsTransport.connect(handlers);',
            'return;',
          );
          res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.send(patched);
        } catch (err) {
          next(err);
        }
      });
    }
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Aetheris AI server listening on http://localhost:${PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
