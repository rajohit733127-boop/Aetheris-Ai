import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { ai, formatGeminiError } from './src/lib/gemini.ts';
import { checkDbHealth } from './src/db/index.ts';
import { requireAuth, optionalAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  adminUpdateUser,
  createConversation,
  createEmailUser,
  createFolder,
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
  getUserSettings,
  listConversations,
  listFolders,
  listModelConfigs,
  listUserFiles,
  logUsage,
  recordUploadedFile,
  sanitizeUser,
  saveMessage,
  searchMessagesKeyword,
  updateConversation,
  updateMessageEmbedding,
  updateModelConfig,
  updateUserDisplayName,
  updateUserPasswordHash,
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
function rateLimit(maxPerMinute: number) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    const key = `${req.user?.uid || req.ip || 'anon'}:${req.path}`;
    const now = Date.now();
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

// Track active deep research sessions started by this server for ownership checks
const researchOwners = new Map<string, string>();

const ALLOWED_CHAT_MODELS = new Set([
  'gemini-helium',
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-4-argon',
  'gemini-4-carbon',
]);

const ALLOWED_RESEARCH_AGENTS = new Set([
  'deep-research-preview-04-2026',
  'deep-research-max-preview-04-2026',
]);

function buildSystemInstruction(mode: string, customInstruction?: string): string {
  const base =
    'You are Aetheris, a precision AI research, reasoning, and engineering assistant. Format answers cleanly in Markdown with tables and LaTeX math ($...$ / $$...$$) where helpful.';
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
  if (status === 429 || status === 402 || status === 404 || status === 503) return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /(quota|paid tier|billing|resource_exhausted|rate limit|free tier|no longer available|high demand|overloaded|unavailable)/i.test(msg);
}

function resolveFallbackThinkingLevel(requestedModel: string, mode: string): 'high' | 'medium' | 'minimal' {
  if (
    requestedModel === 'gemini-4-carbon' ||
    requestedModel === 'gemini-4-argon' ||
    requestedModel === 'gemini-4-neon' ||
    mode === 'reasoning'
  ) {
    return 'high';
  }
  if (
    requestedModel === 'gemini-4-hydrogen' ||
    mode === 'coding' ||
    mode === 'study' ||
    mode === 'research'
  ) {
    return 'medium';
  }
  return 'minimal';
}

function enhanceSystemInstructionForProfile(base: string, requestedModel: string): string {
  if (requestedModel === 'gemini-4-carbon') {
    return `${base}\n\n[Depth Profile: Carbon — Deep Thinking]\nAnalyze carefully from first principles, verify every assumption and edge case step-by-step, and present a clear, authoritative, well-structured answer.`;
  }
  if (requestedModel === 'gemini-4-neon') {
    return `${base}\n\n[Depth Profile: Neon — Advanced Reasoning]\nDeliver balanced multi-step reasoning, highlight key nuances and trade-offs clearly, and keep the structure crisp and easy to scan.`;
  }
  if (requestedModel === 'gemini-4-argon') {
    return `${base}\n\n[Depth Profile: Argon — Analytical Reasoning]\nWork through constraints systematically, double-check logic and calculations, and summarize conclusions clearly.`;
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
  app.set('trust proxy', 1);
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
    if (authHeader && authHeader.startsWith('Bearer aeth_')) {
      const token = authHeader.slice('Bearer '.length).trim();
      if (token) {
        await deleteUserSession(hashSessionToken(token));
      }
    }
    res.json({ ok: true });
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
      const settings = await getUserSettings(dbUser.id);
      res.json({ user: dbUser, settings });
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

    const model = ALLOWED_CHAT_MODELS.has(requestedModel) ? requestedModel : 'gemini-helium';
    const mode = typeof requestedMode === 'string' ? requestedMode : 'chat';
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

    try {
      if (req.user) {
        const dbUser = await getOrCreateUser({
          uid: req.user.uid,
          email: req.user.email || '',
          displayName: req.user.name || '',
          photoUrl: req.user.picture || '',
        });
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

      // Generation config strictly honoring model capabilities (no max_output_tokens on gemini-4-carbon!)
      const generationConfig: Record<string, unknown> = {};
      if (model === 'gemini-4-carbon' || model === 'gemini-4-argon') {
        generationConfig.thinking_level = 'high';
      } else if (model === 'gemini-3.5-flash-lite') {
        generationConfig.thinking_level = 'minimal';
      } else if (
        mode === 'reasoning' &&
        (model === 'gemini-helium' || model === 'gemini-4-hydrogen' || model === 'gemini-4-neon')
      ) {
        generationConfig.thinking_level = 'high';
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
        const isHighReasoningModel =
          model === 'gemini-4-carbon' ||
          model === 'gemini-4-neon' ||
          model === 'gemini-4-argon';
        const rawCandidates = isHighReasoningModel
          ? ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-3.1-flash-lite', 'gemini-helium']
          : ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.5-flash', 'gemini-helium'];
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

      for await (const event of stream) {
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

  // Free-tier Image Redesign & Vector Graphic Generation (uses gemini-helium — NO paid API key required)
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

        let usedModel = 'gemini-helium';
        let interaction: unknown;
        try {
          interaction = await (ai.interactions.create as unknown as (
            p: Record<string, unknown>,
            opts?: { maxRetries?: number; timeout?: number },
          ) => Promise<unknown>)(
            {
              model: 'gemini-helium',
              system_instruction:
                'You are an expert photo retoucher and graphic art director. Inspect the uploaded image and return ONLY a JSON object with concrete canvas edit parameters that genuinely fulfill the user redesign request. Use tasteful, realistic values: brightness (0.5-1.5, neutral 1), contrast (0.6-1.6, neutral 1), saturation (0-1.9, neutral 1), grayscale (0-1), sepia (0-1), hueRotate (-180..180), blur (0-8), vignette (0-0.7), tintColor/backgroundColor/gradientFrom/gradientTo/textColor as 6-digit hex strings, tintOpacity (0-0.45), borderRadius (0-40), framePadding (0-80), textPosition ("top" | "center" | "bottom" | "none"), rotation (0 | 90 | 180 | 270), flipHorizontal (boolean). Leave headline/subheadline/badge empty and textPosition "none" unless the user asks for text, a poster, cover, card, banner, or redesign layout.',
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
            { maxRetries: 0, timeout: 25000 },
          );
        } catch (err) {
          if (!isQuotaOrPaidTierError(err)) throw err;
          usedModel = 'gemini-3.5-flash-lite';
          interaction = await (ai.interactions.create as unknown as (
            p: Record<string, unknown>,
            opts?: { maxRetries?: number; timeout?: number },
          ) => Promise<unknown>)(
            {
              model: usedModel,
              system_instruction:
                'You are an expert photo retoucher and graphic art director. Inspect the uploaded image and return ONLY a JSON object with concrete canvas edit parameters that genuinely fulfill the user redesign request. Use tasteful, realistic values: brightness (0.5-1.5, neutral 1), contrast (0.6-1.6, neutral 1), saturation (0-1.9, neutral 1), grayscale (0-1), sepia (0-1), hueRotate (-180..180), blur (0-8), vignette (0-0.7), tintColor/backgroundColor/gradientFrom/gradientTo/textColor as 6-digit hex strings, tintOpacity (0-0.45), borderRadius (0-40), framePadding (0-80), textPosition ("top" | "center" | "bottom" | "none"), rotation (0 | 90 | 180 | 270), flipHorizontal (boolean). Leave headline/subheadline/badge empty and textPosition "none" unless the user asks for text, a poster, cover, card, banner, or redesign layout.',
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
            { maxRetries: 0, timeout: 25000 },
          );
        }

        const rawText = (((interaction as unknown as { output_text?: string }).output_text) || '{}').trim();
        let parsed: Record<string, unknown> = {};
        try {
          parsed = JSON.parse(rawText);
        } catch {
          const match = rawText.match(/\{[\s\S]*\}/);
          if (match) parsed = JSON.parse(match[0]);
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

      // Vector SVG graphic generation / redesign (free-tier gemini-helium with flash-lite fallback)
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

      let usedSvgModel = 'gemini-helium';
      let interaction: unknown;
      try {
        interaction = await (ai.interactions.create as unknown as (
          p: Record<string, unknown>,
          opts?: { maxRetries?: number; timeout?: number },
        ) => Promise<unknown>)(
          {
            model: usedSvgModel,
            system_instruction: svgSystemPrompt,
            input: contentBlocks,
            store: false,
          },
          { maxRetries: 0, timeout: 30000 },
        );
      } catch (err) {
        if (!isQuotaOrPaidTierError(err)) throw err;
        usedSvgModel = 'gemini-3.5-flash-lite';
        interaction = await (ai.interactions.create as unknown as (
          p: Record<string, unknown>,
          opts?: { maxRetries?: number; timeout?: number },
        ) => Promise<unknown>)(
          {
            model: usedSvgModel,
            system_instruction: svgSystemPrompt,
            input: contentBlocks,
            store: false,
            generation_config: { thinking_level: 'medium' },
          },
          { maxRetries: 0, timeout: 30000 },
        );
      }

      const rawOutput = ((interaction as unknown as { output_text?: string }).output_text) || '';
      const rawSvg = extractSvgFromText(rawOutput);
      const cleanSvg = rawSvg ? sanitizeSvg(rawSvg) : '';
      if (!cleanSvg) {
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
        model: 'gemini-helium',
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
      if (interactionId && req.user?.uid) {
        researchOwners.set(interactionId, req.user.uid);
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
    if (owner && req.user?.uid && owner !== req.user.uid) {
      res.status(403).json({ error: 'Access denied to this research session.' });
      return;
    }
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
              images.push(`data:${c.mime_type || 'image/png'};base64,${c.data}`);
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
      const batchRes = await fetch(
        `https://docs.googleapis.com/v1/documents/${docData.documentId}:batchUpdate`,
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
        url: `https://docs.google.com/document/d/${docData.documentId}/edit`,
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

      if (requests.length > 0) {
        await fetch(
          `https://slides.googleapis.com/v1/presentations/${pres.presentationId}:batchUpdate`,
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
        url: `https://docs.google.com/presentation/d/${pres.presentationId}/edit`,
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
