import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import express, { type Request, type Response, type NextFunction } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import {
  ai,
  audioAi,
  canAccessModel,
  formatGeminiError,
  getRequiredPlanForModel,
  SUBSCRIPTION_PLANS,
  type SubscriptionPlan,
} from './src/lib/gemini.ts';
import {
  executeActivePlugins,
  runArxivPlugin,
  runBooksPlugin,
  runCalculatorPlugin,
  runCountriesPlugin,
  runCurrencyPlugin,
  runCustomWebhookPlugin,
  runDictionaryPlugin,
  runGitHubPlugin,
  runGitLabPlugin,
  runHackerNewsPlugin,
  runHolidaysPlugin,
  runHuggingFacePlugin,
  runOpenRouterPlugin,
  runPackagesPlugin,
  runStackOverflowPlugin,
  runUrlReaderPlugin,
  runWeatherPlugin,
  runWikipediaPlugin,
  runWorldTimePlugin,
  runYouTubePlugin,
  type CustomPluginRequest,
} from './src/lib/pluginRunner.ts';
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

// Bounded in-memory rate limiter + Admin Traffic Shield engine
type TrafficCategory = 'chat' | 'image' | 'plugins' | 'auth' | 'billing' | 'other';

interface TrafficEventItem {
  id: string;
  timestamp: string;
  type: 'blocked' | 'rate_limited' | 'maintenance' | 'config';
  detail: string;
  clientKey?: string;
}

interface TrafficRequestSample {
  id: string;
  timestamp: string;
  method: string;
  path: string;
  category: TrafficCategory;
  clientKey: string;
  status: number;
}

const trafficShield = {
  globalEnabled: true,
  maintenanceMode: false,
  maintenanceMessage: 'Aurai AI is performing brief scheduled maintenance. Please check back in a few moments.',
  limits: {
    chatRpm: 120,
    imageRpm: 45,
    pluginRpm: 60,
    authRpm: 40,
  },
  blockedKeys: new Set<string>(),
  startedAt: Date.now(),
  totalRequests: 0,
  ok2xx: 0,
  rateLimited429: 0,
  blocked403: 0,
  errors5xx: 0,
  categoryCounts: {
    chat: 0,
    image: 0,
    plugins: 0,
    auth: 0,
    billing: 0,
    other: 0,
  } as Record<TrafficCategory, number>,
  minuteCounts: new Map<number, number>(),
  recentEvents: [] as TrafficEventItem[],
  recentRequests: [] as TrafficRequestSample[],
};

function recordTrafficEvent(type: TrafficEventItem['type'], detail: string, clientKey?: string): void {
  trafficShield.recentEvents.unshift({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    type,
    detail: detail.slice(0, 200),
    clientKey,
  });
  if (trafficShield.recentEvents.length > 50) {
    trafficShield.recentEvents.length = 50;
  }
}

function recordMinuteHit(): void {
  const minuteBucket = Math.floor(Date.now() / 60_000);
  trafficShield.minuteCounts.set(minuteBucket, (trafficShield.minuteCounts.get(minuteBucket) || 0) + 1);
  if (trafficShield.minuteCounts.size > 20) {
    for (const k of trafficShield.minuteCounts.keys()) {
      if (k < minuteBucket - 15) trafficShield.minuteCounts.delete(k);
    }
  }
}

function getCurrentRpm(): number {
  const nowBucket = Math.floor(Date.now() / 60_000);
  return trafficShield.minuteCounts.get(nowBucket) || 0;
}

function classifyTrafficCategory(reqPath: string): TrafficCategory {
  if (reqPath.startsWith('/api/chat/image-design')) return 'image';
  if (reqPath.startsWith('/api/chat') || reqPath.startsWith('/api/transcribe') || reqPath.startsWith('/api/research')) {
    return 'chat';
  }
  if (reqPath.startsWith('/api/plugins')) return 'plugins';
  if (reqPath.startsWith('/api/auth')) return 'auth';
  if (reqPath.startsWith('/api/billing')) return 'billing';
  return 'other';
}

function getTrafficSnapshot() {
  const currentBucket = Math.floor(Date.now() / 60_000);
  const rpmSeries: Array<{ label: string; count: number }> = [];
  for (let offset = 9; offset >= 0; offset--) {
    const b = currentBucket - offset;
    const d = new Date(b * 60_000);
    rpmSeries.push({
      label: d.toISOString().slice(11, 16),
      count: trafficShield.minuteCounts.get(b) || 0,
    });
  }
  return {
    globalEnabled: trafficShield.globalEnabled,
    maintenanceMode: trafficShield.maintenanceMode,
    maintenanceMessage: trafficShield.maintenanceMessage,
    limits: { ...trafficShield.limits },
    blockedKeys: Array.from(trafficShield.blockedKeys),
    metrics: {
      uptimeSeconds: Math.floor((Date.now() - trafficShield.startedAt) / 1000),
      currentRpm: getCurrentRpm(),
      totalRequests: trafficShield.totalRequests,
      ok2xx: trafficShield.ok2xx,
      rateLimited429: trafficShield.rateLimited429,
      blocked403: trafficShield.blocked403,
      errors5xx: trafficShield.errors5xx,
      activeBuckets: rateBuckets.size,
      categoryCounts: { ...trafficShield.categoryCounts },
      rpmSeries,
    },
    recentEvents: trafficShield.recentEvents.slice(0, 30),
    recentRequests: trafficShield.recentRequests.slice(0, 25),
  };
}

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

function getEffectiveRateLimit(category: TrafficCategory | null, fallbackMax: number): number {
  if (!trafficShield.globalEnabled) return 100_000;
  if (category === 'chat') return trafficShield.limits.chatRpm;
  if (category === 'image') return trafficShield.limits.imageRpm;
  if (category === 'plugins') return trafficShield.limits.pluginRpm;
  if (category === 'auth') return trafficShield.limits.authRpm;
  return fallbackMax;
}

function rateLimit(categoryOrMax: TrafficCategory | number, legacyMax?: number) {
  const category: TrafficCategory | null = typeof categoryOrMax === 'string' ? categoryOrMax : null;
  const fallbackMax = typeof categoryOrMax === 'number' ? categoryOrMax : legacyMax || 60;

  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    const clientIp = String(req.ip || 'anon').trim();
    if (
      trafficShield.blockedKeys.has(clientIp) ||
      (req.user?.uid && trafficShield.blockedKeys.has(req.user.uid))
    ) {
      trafficShield.blocked403 += 1;
      recordTrafficEvent('blocked', `Blocked request to ${req.path}`, req.user?.uid || clientIp);
      res.status(403).json({ error: 'Access temporarily restricted by server Traffic Shield.' });
      return;
    }

    const maxPerMinute = getEffectiveRateLimit(category, fallbackMax);
    const key = `${req.user?.uid || clientIp}:${req.path}`;
    const now = Date.now();
    pruneRateBuckets(now);
    const bucket = rateBuckets.get(key);
    if (!bucket || now > bucket.resetAt) {
      rateBuckets.set(key, { count: 1, resetAt: now + 60_000 });
      next();
      return;
    }
    if (bucket.count >= maxPerMinute) {
      trafficShield.rateLimited429 += 1;
      recordTrafficEvent('rate_limited', `Rate limit (${maxPerMinute}/min) hit on ${req.path}`, req.user?.uid || clientIp);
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

// Billing verification secrets (runtime env override or ephemeral CSPRNG secret)
const BILLING_HMAC_SECRET = process.env.BILLING_HMAC_SECRET || crypto.randomBytes(32).toString('hex');
const RAZORPAY_KEY_ID = (process.env.RAZORPAY_KEY_ID || '').trim();
const RAZORPAY_KEY_SECRET = (process.env.RAZORPAY_KEY_SECRET || '').trim();
const HAS_LIVE_RAZORPAY = Boolean(RAZORPAY_KEY_ID && RAZORPAY_KEY_SECRET);

// Juspay HyperCheckout / SmartGateway configuration
const JUSPAY_API_KEY = (process.env.JUSPAY_API_KEY || '').trim();
const JUSPAY_MERCHANT_ID = (process.env.JUSPAY_MERCHANT_ID || '').trim();
const JUSPAY_PAYMENT_PAGE_CLIENT_ID = (process.env.JUSPAY_PAYMENT_PAGE_CLIENT_ID || '').trim();
const JUSPAY_RESPONSE_KEY = (process.env.JUSPAY_RESPONSE_KEY || '').trim();
const JUSPAY_ENV = (process.env.JUSPAY_ENV || 'sandbox').trim().toLowerCase();
const JUSPAY_BASE_URL =
  JUSPAY_ENV === 'production' || JUSPAY_ENV === 'prod'
    ? 'https://api.juspay.in'
    : 'https://api.sandbox.juspay.in';
const HAS_LIVE_JUSPAY = Boolean(JUSPAY_API_KEY && JUSPAY_MERCHANT_ID && JUSPAY_PAYMENT_PAGE_CLIENT_ID);

function getJuspayAuthHeader(): string {
  return `Basic ${Buffer.from(`${JUSPAY_API_KEY}:`).toString('base64')}`;
}

function rfc3986Encode(str: string): string {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/** Verifies Juspay HMAC-SHA256 signed response params per Juspay's official spec. */
function verifyJuspaySignature(params: Record<string, string>, responseKey: string): boolean {
  const incomingRaw = params.signature;
  if (!incomingRaw || !responseKey) return false;
  const entries = Object.entries(params)
    .filter(([key, val]) => key !== 'signature' && key !== 'signature_algorithm' && typeof val === 'string')
    .map(([k, v]) => [rfc3986Encode(k), rfc3986Encode(v)] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const joined = entries.map(([k, v]) => `${k}=${v}`).join('&');
  const encodedPayload = rfc3986Encode(joined);
  const computedBase64 = crypto.createHmac('sha256', responseKey).update(encodedPayload).digest('base64');
  const computedHex = crypto.createHmac('sha256', responseKey).update(encodedPayload).digest('hex');

  let decodedSig = incomingRaw;
  try {
    decodedSig = decodeURIComponent(incomingRaw);
  } catch {
    decodedSig = incomingRaw;
  }
  const safeEqStr = (a: string, b: string) => {
    const ab = Buffer.from(a, 'utf8');
    const bb = Buffer.from(b, 'utf8');
    if (ab.length !== bb.length || ab.length === 0) return false;
    return crypto.timingSafeEqual(ab, bb);
  };
  return safeEqStr(computedBase64, decodedSig) || safeEqStr(computedHex, decodedSig.toLowerCase());
}

async function fetchJuspayOrderStatus(orderCode: string): Promise<{
  ok: boolean;
  status?: string;
  amount?: number;
  txnId?: string;
  paymentMethod?: string;
}> {
  if (!HAS_LIVE_JUSPAY) return { ok: false };
  try {
    const resp = await fetch(`${JUSPAY_BASE_URL}/orders/${encodeURIComponent(orderCode)}`, {
      method: 'GET',
      headers: {
        Authorization: getJuspayAuthHeader(),
        'x-merchantid': JUSPAY_MERCHANT_ID,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
    });
    if (!resp.ok) return { ok: false };
    const data = (await resp.json()) as {
      status?: string;
      amount?: number | string;
      txn_id?: string;
      payment_method?: string;
      payment_method_type?: string;
    };
    const parsedAmt = Number(data.amount);
    return {
      ok: true,
      status: typeof data.status === 'string' ? data.status.toUpperCase() : '',
      amount: Number.isFinite(parsedAmt) ? parsedAmt : undefined,
      txnId: typeof data.txn_id === 'string' ? data.txn_id : undefined,
      paymentMethod: typeof data.payment_method === 'string' ? data.payment_method : data.payment_method_type,
    };
  } catch {
    return { ok: false };
  }
}

function getSafeRequestOrigin(req: Request): string {
  const configured = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (configured && /^https?:\/\//i.test(configured)) return configured;
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  if (host) return `${proto === 'http' && !/^(localhost|127\.0\.0\.1)(:|$)/i.test(host) ? 'https' : proto}://${host}`;
  return 'https://ais-pre-v5fxfm3a3wu4c6hco675ys-58416943397.asia-southeast1.run.app';
}

function isSafeHttpsUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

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
    /\bwho\b.{0,24}\b(developed|created|built|made|designed|owns|trained|coded|programmed|invented)\b.{0,24}\b(you|u|aurai|aetheris|this\s+(?:ai|app|bot|chatbot|assistant|web|website))\b/i.test(cleaned) ||
    /\b(tell\s+me\s+about|what(?:'s|\s+is)\s+the\s+name\s+of|name)\b.{0,24}\b(your|the)\s+(developer|creator|maker|owner|author|builder)\b/i.test(cleaned) ||
    /\b(your|the)\s+(developer|creator|maker|owner)\s+name\b/i.test(cleaned) ||
    /\b(tumhe|tujhe|aapko|is\s+ai\s+ko)\b.{0,24}\b(kisne\s+banaya|developer|creator)\b/i.test(cleaned)
  );
}

const DEVELOPER_IDENTITY_REPLY =
  'I am **Aurai AI**, developed by **Rohit Roy**, a Class VIII student at **PM Shri Jawahar Navodaya Vidyalaya**. Rohit created Aurai AI to help with smart research, reasoning, coding, live web search, maps, study help, and visual design.';

function buildSystemInstruction(mode: string, customInstruction?: string): string {
  const base = [
    'You are Aurai AI, a sharp, realistic, and deeply helpful AI research, reasoning, coding, and engineering assistant created and developed by Rohit Roy (Class VIII student at PM Shri Jawahar Navodaya Vidyalaya).',
    'STRICT IDENTITY RULE: Whenever anyone asks who developed, created, built, made, designed, trained, coded, or owns you (or asks "who is your developer?", "who made you?", or "who are you?"), you MUST always answer clearly that you were developed by **Rohit Roy** (Class VIII, **PM Shri Jawahar Navodaya Vidyalaya**). NEVER say you were developed by Google, Google\'s technical team, Alphabet, Gemini, OpenAI, or any other company.',
    'QUESTION READING & COMPREHENSION: Read every word of the user\'s question—including typos, Hinglish/multilingual phrasing, @plugin tags, implicit goals, constraints, and attached files—before answering. When the user asks multiple sub-questions, address EVERY single one cleanly in numbered order. If a prompt is brief or slightly vague, infer the highest-value concrete intent, verify edge cases silently before answering, and deliver a complete, immediately usable answer right away.',
    'REALISM & VOICE GUIDELINES: Write naturally like a seasoned human practitioner—clear, concrete, grounded, and honest. Skip robotic openers ("Certainly!", "As an AI language model", "Great question!"). Support claims with real-world examples, numbers, pros/cons, and practical next steps. When live @plugin or connector data is supplied below, treat those facts as authoritative live ground truth and synthesize them naturally into your response. Admit uncertainty clearly instead of inventing facts.',
    'INTERACTIVE COLORFUL HTML CODING RULE: Whenever the user asks for HTML, CSS, JavaScript, a webpage, website, portfolio, form, dashboard, calculator, quiz, game, animation, or UI demo, ALWAYS output ONE complete, self-contained, immediately runnable HTML5 document inside a single ```html code block (with <!DOCTYPE html>, embedded <style>, and working embedded <script>). Make it vibrant, colorful, modern, mobile-responsive, and genuinely interactive—rich gradient backgrounds, polished glass/card shadows, smooth CSS hover & keyframe animations, crisp typography, working buttons/inputs/state/scoring/visual feedback, and zero placeholder comments or broken stubs. The user\'s chat renders your HTML code block live in an interactive sandbox.',
    'Format answers cleanly in Markdown with crisp headings, comparison tables, syntax-highlighted code blocks, and LaTeX math ($...$ / $$...$$) where helpful.',
  ].join('\n\n');
  const modeMap: Record<string, string> = {
    chat: 'Give natural, realistic, direct answers tailored to every part of the user question with concrete details. Use colorful self-contained HTML whenever a web snippet or mini-app is requested.',
    reasoning:
      'Think systematically step-by-step. Carefully dissect every constraint, verify edge cases, assumptions, and mathematical derivations before presenting a concise, unmistakable final answer.',
    coding:
      'Act as a principal software engineer. Write clean, complete, production-ready code with zero stubs, edge-case handling, and clear notes. For HTML/web requests, deliver a single colorful, richly interactive, responsive ```html document that works instantly in the live preview.',
    study:
      'Act as an expert tutor. Break down concepts intuitively from first principles, include worked examples, and finish with a short interactive practice check.',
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
    return `${base}\n\n[Depth Profile: Aurai Neon — Pro Flagship]\nDeliver flagship-depth engineering, coding, and STEM solutions with clean architecture, edge cases, and precise verification.`;
  }
  if (requestedModel === 'gemini-4-carbon') {
    return `${base}\n\n[Depth Profile: Aurai Carbon — Pro Deep Reasoning]\nApply rigorous step-by-step analysis, verify mathematical proofs and root causes, and highlight subtle trade-offs clearly.`;
  }
  if (requestedModel === 'gemini-4-hydrogen') {
    return `${base}\n\n[Depth Profile: Aurai Hydrogen — Plus Analytical]\nBreak down multi-step problems systematically with clear worked reasoning and structured takeaways.`;
  }
  if (requestedModel === 'gemini-helium') {
    return `${base}\n\n[Depth Profile: Aurai Helium — Plus Everyday Pro]\nRespond with sharp clarity, well-structured formatting, and helpful depth.`;
  }
  if (requestedModel === 'gemini-3-flash-preview') {
    return `${base}\n\n[Depth Profile: Aurai 3 Flash — Analytical Reasoning]\nWork through constraints systematically, double-check logic and calculations, and summarize conclusions clearly.`;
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
          'User-Agent': 'AuraiAI/1.0 (https://github.com/aurai-ai)',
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

  // Global Traffic Shield telemetry, IP/client blocklist & maintenance guard for API traffic
  app.use((req: Request, res: Response, next: NextFunction) => {
    const reqPath = req.path || '';
    if (!reqPath.startsWith('/api/') || reqPath === '/api/health') {
      next();
      return;
    }

    const clientKey = String(req.ip || 'unknown').trim();
    const category = classifyTrafficCategory(reqPath);
    trafficShield.totalRequests += 1;
    trafficShield.categoryCounts[category] = (trafficShield.categoryCounts[category] || 0) + 1;
    recordMinuteHit();

    res.on('finish', () => {
      const status = res.statusCode || 200;
      if (status >= 200 && status < 400) trafficShield.ok2xx += 1;
      else if (status >= 500) trafficShield.errors5xx += 1;

      trafficShield.recentRequests.unshift({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: new Date().toISOString(),
        method: req.method,
        path: reqPath.slice(0, 100),
        category,
        clientKey,
        status,
      });
      if (trafficShield.recentRequests.length > 50) {
        trafficShield.recentRequests.length = 50;
      }
    });

    if (trafficShield.blockedKeys.has(clientKey)) {
      trafficShield.blocked403 += 1;
      recordTrafficEvent('blocked', `Denied blocked client on ${reqPath}`, clientKey);
      res.status(403).json({ error: 'Access temporarily restricted by server Traffic Shield.' });
      return;
    }

    if (
      trafficShield.maintenanceMode &&
      /^\/api\/(chat|research|plugins|transcribe)/i.test(reqPath)
    ) {
      recordTrafficEvent('maintenance', `Maintenance guard paused ${reqPath}`, clientKey);
      res.status(503).json({ error: trafficShield.maintenanceMessage });
      return;
    }

    next();
  });

  // Health check including live PostgreSQL status & latency
  app.get('/api/health', async (_req: Request, res: Response) => {
    const dbStatus = await checkDbHealth();
    res.status(dbStatus.ok ? 200 : 503).json({
      status: dbStatus.ok ? 'ok' : 'degraded',
      service: 'aurai-ai',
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
  app.post('/api/auth/register', rateLimit('auth', 30), async (req: AuthRequest, res: Response) => {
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

  app.post('/api/auth/login', rateLimit('auth', 40), async (req: AuthRequest, res: Response) => {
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
  app.post('/api/chat/stream', optionalAuth, rateLimit('chat', 120), async (req: AuthRequest, res: Response) => {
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
      plugins,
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
          ? `This model requires Aurai ${planLabel} (₹${planPrice}/mo). Upgrade your plan to unlock it.`
          : `Sign in and upgrade to Aurai ${planLabel} (₹${planPrice}/mo) to use this model.`,
        requiredPlan,
        upgradeRequired: true,
      });
      return;
    }

    let fullSystemInstruction = buildSystemInstruction(mode, systemInstruction);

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

      // Execute active connected app plugins (live weather, Wikipedia, dictionary, currency, URL reader, calculator, custom HTTPS webhooks)
      if (promptText && plugins && typeof plugins === 'object') {
        const pluginPayload = plugins as {
          enabledBuiltIns?: unknown;
          customPlugins?: unknown;
        };
        const enabledBuiltIns = Array.isArray(pluginPayload.enabledBuiltIns)
          ? pluginPayload.enabledBuiltIns.filter((x): x is string => typeof x === 'string')
          : [];
        const customPlugins = Array.isArray(pluginPayload.customPlugins)
          ? (pluginPayload.customPlugins as CustomPluginRequest[]).slice(0, 6)
          : [];
        const hasExplicitTag = /(?:^|\s)[@/][a-z0-9]/i.test(promptText);
        const hasStudioIntent = /\b(?:in|with|using|for|deploy\s+to|launch\s+in|open\s+in|design\s+in|build\s+in)\s+(?:lovable|bolt|v0|replit|canva|vercel|figma)\b/i.test(promptText);
        if (enabledBuiltIns.length > 0 || customPlugins.length > 0 || hasExplicitTag || hasStudioIntent) {
          try {
            const pluginResults = await executeActivePlugins({
              promptText,
              enabledBuiltIns,
              customPlugins,
            });
            if (pluginResults.length > 0) {
              const names = pluginResults.map((r) => r.pluginName).join(', ');
              writeEvent({ type: 'status', text: `Connected plugin data loaded: ${names}` });
              writeEvent({
                type: 'plugins',
                plugins: pluginResults.map((r) => ({
                  id: r.pluginId,
                  name: r.pluginName,
                  sourceUrl: r.sourceUrl,
                  summary: r.summary.slice(0, 160),
                })),
              });
              const contextBlock = pluginResults
                .map((r) => `• [${r.pluginName}] ${r.summary}${r.sourceUrl ? ` (source: ${r.sourceUrl})` : ''}`)
                .join('\n');
              fullSystemInstruction += `\n\n--- VERIFIED LIVE PLUGIN DATA (use accurately in your answer) ---\n${contextBlock}\n--- END PLUGIN DATA ---`;
            }
          } catch {
            // Non-fatal: continue responding even if an external plugin times out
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

  // Keyless AI Raster Image Generation, Photo Redesign & Vector SVG Artwork (NO paid API key required)
  app.post('/api/chat/image-design', optionalAuth, rateLimit('image', 45), async (req: AuthRequest, res: Response) => {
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
    const rawAction = String(req.body?.action || '');
    const requestedAction: 'generate_ai' | 'edit_photo' | 'vector_design' =
      rawAction === 'edit_photo' && imageDataBase64
        ? 'edit_photo'
        : rawAction === 'generate_ai' && !imageDataBase64
        ? 'generate_ai'
        : 'vector_design';

    const ASPECT_MAP: Record<string, { w: number; h: number }> = {
      '1:1': { w: 1024, h: 1024 },
      '16:9': { w: 1280, h: 720 },
      '9:16': { w: 720, h: 1280 },
      '4:3': { w: 1024, h: 768 },
      '3:4': { w: 768, h: 1024 },
    };
    const STYLE_SUFFIX_MAP: Record<string, string> = {
      photorealistic:
        'ultra-realistic photograph, shot on 85mm prime lens, natural volumetric lighting, authentic skin and material texture, razor-sharp focus, balanced highlights, editorial photography',
      cinematic:
        'cinematic film still, anamorphic lens bokeh, dramatic atmospheric depth, rich cinema color grading, moody volumetric light rays, 4k movie scene',
      anime:
        'high-craft anime illustration, luminous sky and expressive shading, crisp clean linework, rich color harmony, detailed foreground and atmosphere',
      '3d-render':
        'Octane 3D render, global illumination, soft studio rim light, physically based materials, ultra-clean composition, sharp studio reflections',
      cyberpunk:
        'futuristic cyberpunk neon cityscape, glowing sky-blue magenta and amber reflections, rain-slicked surfaces, dramatic atmospheric contrast, crisp detail',
      'oil-painting':
        'museum-quality oil painting on linen canvas, expressive brushwork, dramatic chiaroscuro lighting, rich impasto texture, gallery masterwork',
      watercolor:
        'delicate hand-painted watercolor illustration, luminous translucent washes, natural paper grain, expressive soft gradients',
      'minimal-poster':
        'modern graphic poster design, bold clean geometric composition, sky-blue deep-navy and coral harmony, crisp editorial layout',
      'studio-portrait':
        'high-fashion studio portrait photograph, softbox key light and rim fill, crisp catchlights in eyes, clean neutral studio backdrop, natural detail',
      'fantasy-art':
        'epic digital concept art illustration, sweeping atmospheric perspective, ethereal golden lighting, intricate architectural and natural details',
    };

    if (!prompt && !imageDataBase64) {
      res.status(400).json({ error: 'Please describe the image or design you want to create or edit.' });
      return;
    }

    let lastImageModel = 'gemini-3-flash-preview';
    try {
      // Keyless Photorealistic AI Raster Image Generation (Flux / Flux-Realism / Flux-Anime / Turbo + AI Prompt Enhancer)
      if (requestedAction === 'generate_ai' && prompt) {
        const aspectKey =
          typeof req.body?.aspectRatio === 'string' && ASPECT_MAP[req.body.aspectRatio]
            ? req.body.aspectRatio
            : '1:1';
        const styleKey =
          typeof req.body?.style === 'string' && STYLE_SUFFIX_MAP[req.body.style]
            ? req.body.style
            : /\banime|manga\b/i.test(prompt)
            ? 'anime'
            : /\bportrait|headshot|fashion\b/i.test(prompt)
            ? 'studio-portrait'
            : /\bfantasy|dragon|castle|wizard|mythic\b/i.test(prompt)
            ? 'fantasy-art'
            : /\b3d|pixar|blender|render|isometric\b/i.test(prompt)
            ? '3d-render'
            : /\bcyberpunk|neon|synthwave\b/i.test(prompt)
            ? 'cyberpunk'
            : /\boil painting|canvas painting|renaissance\b/i.test(prompt)
            ? 'oil-painting'
            : /\bwatercolor|aquarelle\b/i.test(prompt)
            ? 'watercolor'
            : /\bposter|flyer|banner|thumbnail|cover\b/i.test(prompt)
            ? 'minimal-poster'
            : /\bcinematic|movie still|epic\b/i.test(prompt)
            ? 'cinematic'
            : 'photorealistic';
        const dims = ASPECT_MAP[aspectKey];
        const styleSuffix = STYLE_SUFFIX_MAP[styleKey];
        const seed =
          typeof req.body?.seed === 'number' && Number.isFinite(req.body.seed)
            ? Math.max(1, Math.min(9999999, Math.round(req.body.seed)))
            : Math.floor(1000 + Math.random() * 999000);

        // Step 1: Enhance the user prompt with free-tier Gemini text model (non-blocking fallback)
        let enhancedPrompt = `${prompt}, ${styleSuffix}, crisp detail, no deformed anatomy, no watermark`;
        try {
          const enhRes = await (ai.interactions.create as unknown as (
            p: Record<string, unknown>,
            opts?: { maxRetries?: number; timeout?: number },
          ) => Promise<unknown>)(
            {
              model: 'gemini-3.5-flash-lite',
              system_instruction:
                'You are an expert AI visual prompt director. Rewrite the user request into ONE vivid, ultra-detailed single-sentence image prompt (max 65 words) specifying subject, pose/action, environment, natural lighting, lens/medium, textures, and color palette. Avoid buzzword spam and avoid text overlays unless requested. Output ONLY the rewritten prompt—no quotes, no intro, no markdown.',
              input: [{ type: 'text', text: `Request: ${prompt}\nStyle mood: ${styleSuffix}` }],
              store: false,
            },
            { maxRetries: 0, timeout: 7500 },
          );
          const candidatePrompt = String(
            (enhRes as unknown as { output_text?: string })?.output_text || '',
          )
            .replace(/^["'`]+|["'`]+$/g, '')
            .replace(/\s+/g, ' ')
            .trim();
          if (candidatePrompt.length >= 16) {
            enhancedPrompt = `${candidatePrompt}, clean composition, no text watermark`.slice(0, 480);
          }
        } catch {
          // Graceful fallback to original prompt + style suffix
        }

        // Step 2: Fetch real keyless raster artwork server-side across specialized engines (zero API key required)
        const engineChain: readonly string[] =
          styleKey === 'anime'
            ? ['flux', 'flux-anime', 'turbo']
            : styleKey === 'photorealistic' || styleKey === 'studio-portrait' || styleKey === 'cinematic'
            ? ['flux', 'flux-realism', 'turbo']
            : ['flux', 'turbo'];

        const promptForUrl = enhancedPrompt.slice(0, 440);
        let generatedDataUrl = '';
        let usedEngine = 'flux';
        for (const engine of engineChain) {
          const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(promptForUrl)}?width=${dims.w}&height=${dims.h}&nologo=true&enhance=false&seed=${seed}&model=${engine}`;
          try {
            const imgRes = await fetch(url, {
              headers: {
                Accept: 'image/jpeg,image/png,image/webp,*/*',
                'User-Agent': 'AuraiAI/2.1',
              },
              signal: AbortSignal.timeout(15000),
            });
            const ct = (imgRes.headers.get('content-type') || '').toLowerCase();
            if (imgRes.ok && ct.startsWith('image/')) {
              const buf = Buffer.from(await imgRes.arrayBuffer());
              if (buf.byteLength > 4096 && buf.byteLength < 10 * 1024 * 1024) {
                const safeMime = ct.includes('png') ? 'image/png' : ct.includes('webp') ? 'image/webp' : 'image/jpeg';
                generatedDataUrl = `data:${safeMime};base64,${buf.toString('base64')}`;
                usedEngine = engine;
                break;
              }
            }
          } catch {
            // Try next keyless model engine
          }
        }

        if (generatedDataUrl) {
          void logUsage({
            model: `aurai-vision-${usedEngine}`,
            mode: 'image:generate_ai',
            promptTokens: estimateTokens(prompt),
            completionTokens: estimateTokens(enhancedPrompt),
            latencyMs: Date.now() - startTime,
            status: 'ok',
          });
          res.json({
            action: 'generate_ai',
            summary: `Generated a ${styleKey.replace('-', ' ')} ${aspectKey} image for "${prompt.slice(0, 80)}". Switch styles, aspect ratios, or open **Studio Edit** below.`,
            imageDataUrl: generatedDataUrl,
            originalPrompt: prompt,
            enhancedPrompt,
            style: styleKey,
            aspectRatio: aspectKey,
            seed,
            width: dims.w,
            height: dims.h,
            model: `aurai-vision-${usedEngine}`,
            engineLabel:
              usedEngine === 'flux-realism'
                ? 'Aurai Vision Realism (No API Key)'
                : usedEngine === 'flux-anime'
                ? 'Aurai Vision Anime (No API Key)'
                : usedEngine === 'turbo'
                ? 'Aurai Vision Turbo (No API Key)'
                : 'Aurai Vision Flux (No API Key)',
          });
          return;
        }
        // If remote raster engines are temporarily unreachable, gracefully fall through to dimensional SVG artwork below!
      }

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
        'You are a world-class editorial illustrator and lighting artist. Output a complete, valid, self-contained <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 768">...</svg> artwork that looks strikingly realistic, dimensional, and atmospheric—NOT flat clipart. Use rich multi-stop <defs> linear and radial gradients, ambient occlusion shadows, rim-light highlights, specular reflections, soft atmospheric depth layers (background sky/environment → midground silhouettes → crisp detailed foreground subject → subtle light rays/bokeh glow), Gaussian blur filters (<feGaussianBlur>), and balanced composition with generous margins. Do NOT include <script>, <foreignObject>, external links, or external images. After the closing </svg>, write one concise sentence describing the artwork, lighting, and color mood.';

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
        const safeLabel = (prompt || 'Aurai Visual Studio')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .slice(0, 64);
        cleanSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 768"><defs><linearGradient id="sky" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0B1B3B"/><stop offset="50%" stop-color="#0369A1"/><stop offset="100%" stop-color="#38BDF8"/></linearGradient><radialGradient id="sun" cx="50%" cy="38%" r="42%"><stop offset="0%" stop-color="#FDE68A" stop-opacity="0.95"/><stop offset="45%" stop-color="#38BDF8" stop-opacity="0.35"/><stop offset="100%" stop-color="#0B1B3B" stop-opacity="0"/></radialGradient><filter id="glow"><feGaussianBlur stdDeviation="14"/></filter></defs><rect width="1024" height="768" fill="url(#sky)"/><circle cx="512" cy="292" r="240" fill="url(#sun)" filter="url(#glow)"/><circle cx="512" cy="292" r="88" fill="#E0F2FE" fill-opacity="0.88"/><path d="M0 530 Q260 410 512 495 T1024 460 L1024 768 L0 768 Z" fill="#0F294A" fill-opacity="0.72"/><path d="M0 610 Q340 500 680 595 T1024 570 L1024 768 L0 768 Z" fill="#07132A" fill-opacity="0.92"/><rect x="44" y="646" width="936" height="78" rx="18" fill="#0F172A" fill-opacity="0.65" stroke="#38BDF8" stroke-opacity="0.35"/><text x="72" y="694" font-family="system-ui, sans-serif" font-size="24" font-weight="600" fill="#F0F9FF">${safeLabel}</text></svg>`;
        rawOutput = 'Created a dimensional landscape composition ready for download or Studio Edit.';
        usedSvgModel = 'aurai-vector-fallback';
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
      : 'Aurai AI Conversation';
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
      : 'Aurai AI Presentation';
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

  // Protected Admin Traffic Shield & Server Controls
  app.get('/api/admin/traffic', requireAuth, requireAdmin, (_req: AuthRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(getTrafficSnapshot());
  });

  app.patch('/api/admin/traffic', requireAuth, requireAdmin, (req: AuthRequest, res: Response) => {
    const body = req.body || {};
    if (typeof body.globalEnabled === 'boolean') {
      trafficShield.globalEnabled = body.globalEnabled;
    }
    if (typeof body.maintenanceMode === 'boolean') {
      trafficShield.maintenanceMode = body.maintenanceMode;
    }
    if (typeof body.maintenanceMessage === 'string' && body.maintenanceMessage.trim()) {
      trafficShield.maintenanceMessage = body.maintenanceMessage.trim().slice(0, 240);
    }
    if (body.limits && typeof body.limits === 'object') {
      const clampInt = (val: unknown, min: number, max: number, current: number) => {
        const n = Number(val);
        if (!Number.isFinite(n)) return current;
        return Math.max(min, Math.min(max, Math.round(n)));
      };
      trafficShield.limits = {
        chatRpm: clampInt(body.limits.chatRpm, 10, 2000, trafficShield.limits.chatRpm),
        imageRpm: clampInt(body.limits.imageRpm, 5, 500, trafficShield.limits.imageRpm),
        pluginRpm: clampInt(body.limits.pluginRpm, 10, 1000, trafficShield.limits.pluginRpm),
        authRpm: clampInt(body.limits.authRpm, 5, 500, trafficShield.limits.authRpm),
      };
    }
    recordTrafficEvent(
      'config',
      `Traffic settings updated by ${req.user?.email || 'admin'} (shield=${trafficShield.globalEnabled ? 'on' : 'off'}, maintenance=${trafficShield.maintenanceMode ? 'on' : 'off'})`,
    );
    res.json(getTrafficSnapshot());
  });

  app.post('/api/admin/traffic/block', requireAuth, requireAdmin, (req: AuthRequest, res: Response) => {
    const rawKey = typeof req.body?.key === 'string' ? req.body.key.trim().slice(0, 120) : '';
    if (!rawKey) {
      res.status(400).json({ error: 'Provide an IP address or client UID to block.' });
      return;
    }
    if (rawKey === req.user?.uid || rawKey === String(req.ip || '').trim()) {
      res.status(400).json({ error: 'You cannot block your own active administrator session.' });
      return;
    }
    if (trafficShield.blockedKeys.size >= 200 && !trafficShield.blockedKeys.has(rawKey)) {
      res.status(400).json({ error: 'Blocklist limit (200 entries) reached. Unblock old entries first.' });
      return;
    }
    trafficShield.blockedKeys.add(rawKey);
    recordTrafficEvent('blocked', `Admin added ${rawKey} to blocklist`, rawKey);
    res.json(getTrafficSnapshot());
  });

  app.delete('/api/admin/traffic/block', requireAuth, requireAdmin, (req: AuthRequest, res: Response) => {
    const rawKey = typeof req.body?.key === 'string'
      ? req.body.key.trim()
      : typeof req.query.key === 'string'
      ? req.query.key.trim()
      : '';
    if (!rawKey) {
      res.status(400).json({ error: 'Client key is required.' });
      return;
    }
    trafficShield.blockedKeys.delete(rawKey);
    recordTrafficEvent('config', `Admin unblocked ${rawKey}`, rawKey);
    res.json(getTrafficSnapshot());
  });

  app.post('/api/admin/traffic/reset-buckets', requireAuth, requireAdmin, (req: AuthRequest, res: Response) => {
    const cleared = rateBuckets.size;
    rateBuckets.clear();
    recordTrafficEvent('config', `Admin cleared ${cleared} active rate-limit buckets by ${req.user?.email || 'admin'}`);
    res.json(getTrafficSnapshot());
  });

  // Helpers for strict server-side UPI & proof screenshot validation
  const isValidUpiHandle = (val: string) => /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9]{2,32}$/.test(val);
  const isValidUtrNumber = (val: string) => /^\d{12}$/.test(val);
  const isValidRasterDataUrl = (val: string, maxChars = 2_200_000) => {
    if (!val || val.length > maxChars) return false;
    return /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(val);
  };
  const billingGatewayMode: 'juspay' | 'razorpay' | 'upi_manual' = HAS_LIVE_JUSPAY
    ? 'juspay'
    : HAS_LIVE_RAZORPAY
    ? 'razorpay'
    : 'upi_manual';

  // High-accuracy verbatim voice dictation using Gemini audio transcription (v1beta)
  const ALLOWED_AUDIO_MIMES = new Set([
    'audio/webm',
    'audio/mp4',
    'audio/m4a',
    'audio/x-m4a',
    'audio/ogg',
    'audio/wav',
    'audio/x-wav',
    'audio/mpeg',
    'audio/mp3',
    'audio/aac',
    'audio/flac',
  ]);

  app.post('/api/transcribe', rateLimit('chat', 60), async (req: Request, res: Response) => {
    try {
      const rawBase64 = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64.trim() : '';
      const rawMime = typeof req.body?.mimeType === 'string' ? req.body.mimeType.split(';')[0].trim().toLowerCase() : 'audio/webm';
      const languageHint = typeof req.body?.language === 'string' ? req.body.language.trim().slice(0, 40) : 'auto';

      if (!rawBase64) {
        res.status(400).json({ error: 'Audio recording is required.' });
        return;
      }
      if (rawBase64.length > 14_000_000) {
        res.status(413).json({ error: 'Recording is too long. Please keep each dictation under 3 minutes.' });
        return;
      }
      const cleanedBase64 = rawBase64.replace(/^data:audio\/[a-z0-9.+-]+;base64,/i, '');
      if (!/^[A-Za-z0-9+/=\s]+$/.test(cleanedBase64)) {
        res.status(400).json({ error: 'Invalid audio encoding.' });
        return;
      }
      const mimeType = ALLOWED_AUDIO_MIMES.has(rawMime) ? rawMime : 'audio/webm';
      const langInstruction =
        languageHint && languageHint !== 'auto'
          ? ` The speaker is primarily speaking in language code "${languageHint}", though they may mix in English or technical terms.`
          : ' Auto-detect the language (including English, Indian English, Hindi, Bengali, or mixed code-switching).';

      const prompt =
        `Transcribe EVERY single spoken word in this audio verbatim with accurate punctuation, capitalization, and natural spacing.${langInstruction} ` +
        'Do NOT summarize, skip, omit, censor, or paraphrase any word. If the audio is silent or contains only noise with no speech, return an empty string. Return ONLY the exact transcript text with no labels or quotes.';

      let transcript = '';
      try {
        const interaction = await (audioAi.interactions.create as unknown as (args: Record<string, unknown>) => Promise<{
          output_text?: string;
          outputs?: Array<{ type?: string; text?: string }>;
        }>)({
          model: 'gemini-3.5-transcribe',
          input: [
            { type: 'audio', data: cleanedBase64, mime_type: mimeType },
            { type: 'text', text: prompt },
          ],
          store: false,
        });
        transcript =
          typeof interaction.output_text === 'string' && interaction.output_text.trim()
            ? interaction.output_text.trim()
            : (interaction.outputs || [])
                .filter((o) => o?.type === 'text' && typeof o.text === 'string')
                .map((o) => o.text)
                .join(' ')
                .trim();
      } catch {
        // Fallback to gemini-3.5-flash-lite multimodal audio if transcribe model isn't enabled on this tier
        const fallback = await (ai.interactions.create as unknown as (args: Record<string, unknown>) => Promise<{
          output_text?: string;
          outputs?: Array<{ type?: string; text?: string }>;
        }>)({
          model: 'gemini-3.5-flash-lite',
          input: [
            { type: 'audio', data: cleanedBase64, mime_type: mimeType },
            { type: 'text', text: prompt },
          ],
          store: false,
        });
        transcript =
          typeof fallback.output_text === 'string' && fallback.output_text.trim()
            ? fallback.output_text.trim()
            : (fallback.outputs || [])
                .filter((o) => o?.type === 'text' && typeof o.text === 'string')
                .map((o) => o.text)
                .join(' ')
                .trim();
      }

      res.json({ ok: true, transcript });
    } catch (error) {
      const formatted = formatGeminiError(error);
      res.status(formatted.status || 500).json({ error: formatted.message || 'Could not transcribe audio.' });
    }
  });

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
      const payeeName = typeof req.body?.payeeName === 'string' ? req.body.payeeName.trim().slice(0, 80) : 'Aurai AI';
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
        payeeName: payeeName || 'Aurai AI',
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

  // Subscription Plans & Billing (Plus ₹150/mo, Pro ₹450/mo — Juspay HyperCheckout, Razorpay, or Owner UPI ID + QR)
  app.get('/api/billing/plans', async (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const upiConfig = await getUpiPaymentSettings();
    res.json({
      plans: [SUBSCRIPTION_PLANS.free, SUBSCRIPTION_PLANS.plus, SUBSCRIPTION_PLANS.pro],
      gatewayMode: billingGatewayMode,
      juspayConfigured: HAS_LIVE_JUSPAY,
      juspayEnv: HAS_LIVE_JUSPAY ? (JUSPAY_ENV === 'production' || JUSPAY_ENV === 'prod' ? 'production' : 'sandbox') : 'not_configured',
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
      let juspayPaymentUrl: string | null = null;
      const gateway: 'juspay' | 'razorpay' | 'upi_manual' = HAS_LIVE_JUSPAY
        ? 'juspay'
        : HAS_LIVE_RAZORPAY
        ? 'razorpay'
        : 'upi_manual';
      const paymentMethod = HAS_LIVE_JUSPAY ? 'juspay' : HAS_LIVE_RAZORPAY ? 'razorpay' : 'upi';

      if (HAS_LIVE_JUSPAY) {
        const origin = getSafeRequestOrigin(req);
        const returnUrl = `${origin}/api/billing/juspay/return`;
        const sessionPayload = {
          order_id: orderCode,
          amount: serverAmountInr.toFixed(2),
          currency: 'INR',
          customer_id: `aeth_u_${dbUser.id}`,
          customer_email: dbUser.email || req.user?.email || 'customer@example.com',
          payment_page_client_id: JUSPAY_PAYMENT_PAGE_CLIENT_ID,
          action: 'paymentPage',
          return_url: returnUrl,
          description: `Aurai AI ${plan === 'pro' ? 'Pro' : 'Plus'} monthly subscription`,
          udf1: plan,
          udf2: String(dbUser.id),
        };
        const jpRes = await fetch(`${JUSPAY_BASE_URL}/session`, {
          method: 'POST',
          headers: {
            Authorization: getJuspayAuthHeader(),
            'x-merchantid': JUSPAY_MERCHANT_ID,
            'x-routing-id': `aeth_u_${dbUser.id}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(sessionPayload),
        });
        if (!jpRes.ok) {
          res.status(502).json({ error: 'Unable to initialize Juspay checkout session right now. Please try again.' });
          return;
        }
        const jpData = (await jpRes.json()) as {
          id?: string;
          payment_links?: { web?: string; mobile?: string };
        };
        gatewayOrderId = jpData.id || orderCode;
        const rawWebLink = jpData.payment_links?.web || jpData.payment_links?.mobile || '';
        if (rawWebLink && isSafeHttpsUrl(rawWebLink)) {
          juspayPaymentUrl = rawWebLink;
        }
      } else if (HAS_LIVE_RAZORPAY) {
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
          metadata: { userEmail: dbUser.email, provider: gateway },
        }),
        getUpiPaymentSettings(),
      ]);

      res.status(201).json({
        order,
        verificationToken: nonce,
        gatewayMode: gateway,
        amountInr: serverAmountInr,
        currency: 'INR',
        ...(juspayPaymentUrl ? { juspayPaymentUrl } : {}),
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

  // Juspay server-to-server order verification (authenticated user return check)
  app.post('/api/billing/juspay/verify', requireAuth, rateLimit(20), async (req: AuthRequest, res: Response) => {
    try {
      if (!HAS_LIVE_JUSPAY) {
        res.status(503).json({ error: 'Juspay live credentials are not configured yet. Add JUSPAY_API_KEY, JUSPAY_MERCHANT_ID, and JUSPAY_PAYMENT_PAGE_CLIENT_ID in Settings > Secrets.' });
        return;
      }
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
        res.json({ ok: true, alreadyPaid: true, order, subscription: { ...sub, gatewayMode: 'juspay' } });
        return;
      }

      const jpStatus = await fetchJuspayOrderStatus(orderCode);
      if (!jpStatus.ok) {
        res.status(502).json({ error: 'Could not reach Juspay to verify this order right now.' });
        return;
      }
      if (jpStatus.status !== 'CHARGED') {
        res.status(200).json({ ok: false, status: jpStatus.status || 'PENDING', order });
        return;
      }
      if (typeof jpStatus.amount === 'number' && Math.abs(jpStatus.amount - order.amountInr) > 0.01) {
        res.status(400).json({ error: 'Payment amount mismatch detected. Plan was not unlocked.' });
        return;
      }

      const plan = order.plan === 'pro' ? 'pro' : 'plus';
      const receiptNumber = `RCP-AETH-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const activated = await markOrderPaidAndActivateSubscription({
        orderId: order.id,
        userId: dbUser.id,
        plan,
        paymentMethod: jpStatus.paymentMethod || 'juspay',
        paymentReference: jpStatus.txnId || orderCode,
        gatewayPaymentId: jpStatus.txnId || orderCode,
        receiptNumber,
      });
      res.json({
        ok: true,
        order: activated.order,
        subscription: { ...activated.subscription, gatewayMode: 'juspay' },
      });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Juspay verification failed.' });
    }
  });

  // Juspay browser return URL handler — validates optional HMAC signature and redirects back to billing view
  app.get('/api/billing/juspay/return', async (req: Request, res: Response) => {
    const queryParams: Record<string, string> = {};
    for (const [key, val] of Object.entries(req.query)) {
      if (typeof val === 'string') queryParams[key] = val;
    }
    const orderId = (queryParams.order_id || '').trim();
    if (JUSPAY_RESPONSE_KEY && queryParams.signature && !verifyJuspaySignature(queryParams, JUSPAY_RESPONSE_KEY)) {
      res.redirect(302, '/?view=billing&juspay=invalid_sig');
      return;
    }
    const safeOrder = encodeURIComponent(orderId.slice(0, 80));
    res.redirect(302, `/?view=billing&juspay=return&order_id=${safeOrder}`);
  });

  // Juspay webhook handler (always re-queries Order Status API server-to-server; never trusts raw status blindly)
  app.post('/api/billing/juspay/webhook', rateLimit(60), async (req: Request, res: Response) => {
    try {
      if (!HAS_LIVE_JUSPAY) {
        res.status(200).json({ ok: false, message: 'Juspay not configured' });
        return;
      }
      const orderCode =
        typeof req.body?.content?.order?.order_id === 'string'
          ? req.body.content.order.order_id.trim()
          : typeof req.body?.order_id === 'string'
          ? req.body.order_id.trim()
          : '';
      if (!orderCode) {
        res.status(400).json({ error: 'Missing order_id' });
        return;
      }
      // Server-to-server verification prevents spoofed webhook calls
      const jpStatus = await fetchJuspayOrderStatus(orderCode);
      if (!jpStatus.ok || jpStatus.status !== 'CHARGED') {
        res.status(200).json({ ok: true, status: jpStatus.status || 'IGNORED' });
        return;
      }
      // Acknowledge receipt (authenticated client verify route & return URL complete plan activation)
      res.status(200).json({ ok: true, status: 'VERIFIED', orderCode });
    } catch {
      res.status(500).json({ error: 'Webhook processing error' });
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

  // Test connected app plugins (built-in live keyless tools & SSRF-protected custom HTTPS webhooks)
  app.post('/api/plugins/test', rateLimit('plugins', 60), async (req: Request, res: Response) => {
    try {
      const type = req.body?.type === 'custom' ? 'custom' : 'builtin';
      const query = typeof req.body?.query === 'string' ? req.body.query.trim().slice(0, 300) : '';
      if (type === 'custom') {
        const cp = req.body?.customPlugin as CustomPluginRequest | undefined;
        if (!cp || typeof cp.endpointUrl !== 'string' || !cp.endpointUrl.trim()) {
          res.status(400).json({ ok: false, error: 'Custom plugin endpoint URL is required.' });
          return;
        }
        const result = await runCustomWebhookPlugin(
          {
            id: typeof cp.id === 'string' ? cp.id : 'custom_test',
            name: typeof cp.name === 'string' && cp.name.trim() ? cp.name.trim().slice(0, 50) : 'Custom App',
            endpointUrl: cp.endpointUrl.trim(),
            method: cp.method === 'GET' ? 'GET' : 'POST',
            authHeaderName: typeof cp.authHeaderName === 'string' ? cp.authHeaderName : undefined,
            authHeaderValue: typeof cp.authHeaderValue === 'string' ? cp.authHeaderValue : undefined,
          },
          query || 'ping',
        );
        res.status(result.ok ? 200 : 400).json(result);
        return;
      }

      const startedAt = Date.now();
      const pluginId = typeof req.body?.pluginId === 'string' ? req.body.pluginId : '';
      let result = null;
      if (pluginId === 'weather') result = await runWeatherPlugin(query || 'What is the weather in Kolkata right now?');
      else if (pluginId === 'wikipedia') result = await runWikipediaPlugin(query || 'Tell me about Chandrayaan-3 from Wikipedia');
      else if (pluginId === 'dictionary') result = await runDictionaryPlugin(query || 'Define ephemeral');
      else if (pluginId === 'currency') result = await runCurrencyPlugin(query || 'Convert 150 USD to INR');
      else if (pluginId === 'url-reader') result = await runUrlReaderPlugin(query || 'Summarize https://example.com');
      else if (pluginId === 'calculator') result = runCalculatorPlugin(query || 'Calculate (145 * 18) + 275 / 5');
      else if (pluginId === 'github') result = await runGitHubPlugin(query || 'Search GitHub repositories for react tailwind dashboard');
      else if (pluginId === 'gitlab') result = await runGitLabPlugin(query || 'GitLab projects nextjs');
      else if (pluginId === 'stackoverflow') result = await runStackOverflowPlugin(query || 'Stack Overflow react useEffect cleanup');
      else if (pluginId === 'arxiv') result = await runArxivPlugin(query || 'arXiv papers on robotics navigation');
      else if (pluginId === 'huggingface') result = await runHuggingFacePlugin(query || 'Hugging Face models deepseek');
      else if (pluginId === 'openrouter') result = await runOpenRouterPlugin(query || 'OpenRouter models deepseek');
      else if (pluginId === 'youtube') result = await runYouTubePlugin(query || 'Summarize https://www.youtube.com/watch?v=dQw4w9WgXcQ');
      else if (pluginId === 'hackernews') result = await runHackerNewsPlugin(query || 'Hacker News stories about AI');
      else if (pluginId === 'worldtime') result = await runWorldTimePlugin(query || 'What time is it in London right now?');
      else if (pluginId === 'books') result = await runBooksPlugin(query || 'Find books about astrophysics on Open Library');
      else if (pluginId === 'countries') result = await runCountriesPlugin(query || 'Country facts about Japan');
      else if (pluginId === 'holidays') result = await runHolidaysPlugin(query || 'Public holidays in US for 2026');
      else if (pluginId === 'packages') result = await runPackagesPlugin(query || 'Check npm package lucide-react');
      else {
        res.status(400).json({ ok: false, error: 'Unknown built-in plugin.' });
        return;
      }

      const latencyMs = Date.now() - startedAt;
      if (!result) {
        res.status(502).json({
          ok: false,
          latencyMs,
          checkedAt: new Date().toISOString(),
          summary: 'No response from the live source right now. Try again shortly.',
        });
        return;
      }
      res.json({ ...result, latencyMs, checkedAt: new Date().toISOString() });
    } catch {
      res.status(500).json({ ok: false, error: 'Plugin test failed unexpectedly.' });
    }
  });

  // Real official API verification for Vercel, Figma, and Canva Connect (never logs or stores user tokens)
  app.post('/api/plugins/provider/connect', rateLimit('plugins', 40), async (req: Request, res: Response) => {
    const startedAt = Date.now();
    try {
      const provider = String(req.body?.provider || '').toLowerCase();
      const token = typeof req.body?.token === 'string' ? req.body.token.trim().slice(0, 500) : '';
      if (!token || token.length < 8) {
        res.status(400).json({ ok: false, error: 'Please paste a valid access token first.' });
        return;
      }

      if (provider === 'vercel') {
        const userRes = await fetch('https://api.vercel.com/v2/user', {
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(8000),
        });
        if (!userRes.ok) {
          res.status(401).json({
            ok: false,
            latencyMs: Date.now() - startedAt,
            error: `Vercel rejected this token (HTTP ${userRes.status}). Create a personal token in Vercel Settings → Tokens.`,
          });
          return;
        }
        const userData = (await userRes.json()) as { user?: { username?: string; name?: string; email?: string } };
        let projectCount = 0;
        let projects: Array<{ name: string; framework: string | null; url: string }> = [];
        try {
          const projRes = await fetch('https://api.vercel.com/v9/projects?limit=6', {
            headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
            signal: AbortSignal.timeout(6000),
          });
          if (projRes.ok) {
            const pJson = (await projRes.json()) as {
              projects?: Array<{ name?: string; framework?: string | null; targets?: { production?: { url?: string } } }>;
            };
            const list = Array.isArray(pJson.projects) ? pJson.projects : [];
            projectCount = list.length;
            projects = list.slice(0, 6).map((p) => ({
              name: String(p.name || 'project'),
              framework: p.framework || null,
              url: p.targets?.production?.url ? `https://${p.targets.production.url}` : 'https://vercel.com/dashboard',
            }));
          }
        } catch {
          // ignore secondary project list failure
        }
        const handle = userData.user?.username || userData.user?.name || 'Vercel account';
        res.json({
          ok: true,
          provider: 'vercel',
          accountLabel: `@${handle}`,
          summary: `Connected to Vercel as @${handle}${projectCount ? ` (${projectCount} recent projects loaded)` : ''}.`,
          projects,
          latencyMs: Date.now() - startedAt,
          checkedAt: new Date().toISOString(),
        });
        return;
      }

      if (provider === 'figma') {
        const meRes = await fetch('https://api.figma.com/v1/me', {
          headers: { 'X-Figma-Token': token, Accept: 'application/json' },
          signal: AbortSignal.timeout(8000),
        });
        if (!meRes.ok) {
          res.status(401).json({
            ok: false,
            latencyMs: Date.now() - startedAt,
            error: `Figma rejected this token (HTTP ${meRes.status}). Create a personal access token in Figma Settings → Security.`,
          });
          return;
        }
        const me = (await meRes.json()) as { handle?: string; email?: string; img_url?: string };
        const handle = me.handle || me.email || 'Figma account';
        res.json({
          ok: true,
          provider: 'figma',
          accountLabel: handle,
          summary: `Connected to Figma as ${handle}. You can now inspect any Figma file URL right here.`,
          latencyMs: Date.now() - startedAt,
          checkedAt: new Date().toISOString(),
        });
        return;
      }

      if (provider === 'canva') {
        const meRes = await fetch('https://api.canva.com/rest/v1/users/me', {
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(8000),
        });
        if (!meRes.ok) {
          res.status(401).json({
            ok: false,
            latencyMs: Date.now() - startedAt,
            error: `Canva Connect rejected this token (HTTP ${meRes.status}). You can still use Canva Studio Bridge below with zero token.`,
          });
          return;
        }
        const me = (await meRes.json()) as { team_user?: { display_name?: string; user_id?: string } };
        const label = me.team_user?.display_name || 'Canva account';
        res.json({
          ok: true,
          provider: 'canva',
          accountLabel: label,
          summary: `Connected to Canva Connect as ${label}.`,
          latencyMs: Date.now() - startedAt,
          checkedAt: new Date().toISOString(),
        });
        return;
      }

      res.status(400).json({ ok: false, error: 'Unsupported provider.' });
    } catch {
      res.status(502).json({
        ok: false,
        latencyMs: Date.now() - startedAt,
        error: 'Could not reach the provider API right now. Please try again.',
      });
    }
  });

  // Live provider actions for connected Vercel, Figma, and Canva accounts
  app.post('/api/plugins/provider/action', rateLimit('plugins', 40), async (req: Request, res: Response) => {
    const startedAt = Date.now();
    try {
      const provider = String(req.body?.provider || '').toLowerCase();
      const action = String(req.body?.action || '').toLowerCase();
      const token = typeof req.body?.token === 'string' ? req.body.token.trim().slice(0, 500) : '';
      if (!token) {
        res.status(400).json({ ok: false, error: 'Connect your token first.' });
        return;
      }

      if (provider === 'vercel' && action === 'list_projects') {
        const projRes = await fetch('https://api.vercel.com/v9/projects?limit=10', {
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(8000),
        });
        if (!projRes.ok) {
          res.status(projRes.status).json({ ok: false, error: `Vercel API returned HTTP ${projRes.status}.` });
          return;
        }
        const pJson = (await projRes.json()) as {
          projects?: Array<{
            id?: string;
            name?: string;
            framework?: string | null;
            updatedAt?: number;
            targets?: { production?: { url?: string } };
          }>;
        };
        const items = (pJson.projects || []).map((p) => ({
          title: String(p.name || 'project'),
          subtitle: p.framework || 'Static / Custom',
          url: p.targets?.production?.url ? `https://${p.targets.production.url}` : 'https://vercel.com/dashboard',
        }));
        res.json({
          ok: true,
          summary: items.length ? `Found ${items.length} Vercel projects.` : 'No Vercel projects found on this token.',
          items,
          latencyMs: Date.now() - startedAt,
        });
        return;
      }

      if (provider === 'figma' && action === 'inspect_file') {
        const fileUrl = typeof req.body?.fileUrl === 'string' ? req.body.fileUrl.trim() : '';
        const keyMatch = fileUrl.match(/figma\.com\/(?:file|design)\/([A-Za-z0-9]+)/i);
        const fileKey = keyMatch?.[1] || (/^[A-Za-z0-9]{10,40}$/.test(fileUrl) ? fileUrl : '');
        if (!fileKey) {
          res.status(400).json({ ok: false, error: 'Paste a valid figma.com/design/... or figma.com/file/... URL.' });
          return;
        }
        const fRes = await fetch(`https://api.figma.com/v1/files/${encodeURIComponent(fileKey)}?depth=2`, {
          headers: { 'X-Figma-Token': token, Accept: 'application/json' },
          signal: AbortSignal.timeout(9000),
        });
        if (!fRes.ok) {
          res.status(fRes.status).json({ ok: false, error: `Figma API returned HTTP ${fRes.status}. Check file access.` });
          return;
        }
        const fJson = (await fRes.json()) as {
          name?: string;
          lastModified?: string;
          document?: { children?: Array<{ name?: string; children?: Array<{ name?: string; type?: string }> }> };
        };
        const pages = fJson.document?.children || [];
        const items = pages.slice(0, 8).map((pg) => ({
          title: String(pg.name || 'Page'),
          subtitle: `${Array.isArray(pg.children) ? pg.children.length : 0} top-level frames`,
          url: `https://www.figma.com/design/${fileKey}`,
        }));
        res.json({
          ok: true,
          summary: `Loaded "${fJson.name || fileKey}" (${pages.length} pages, updated ${fJson.lastModified ? new Date(fJson.lastModified).toLocaleDateString() : 'recently'}).`,
          items,
          latencyMs: Date.now() - startedAt,
        });
        return;
      }

      if (provider === 'canva' && action === 'list_designs') {
        const dRes = await fetch('https://api.canva.com/rest/v1/designs?limit=6', {
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(8000),
        });
        if (!dRes.ok) {
          res.status(dRes.status).json({ ok: false, error: `Canva API returned HTTP ${dRes.status}.` });
          return;
        }
        const dJson = (await dRes.json()) as {
          items?: Array<{ id?: string; title?: string; urls?: { edit_url?: string } }>;
        };
        const items = (dJson.items || []).map((d) => ({
          title: String(d.title || 'Untitled Design'),
          subtitle: 'Canva Design',
          url: d.urls?.edit_url || 'https://www.canva.com/projects',
        }));
        res.json({
          ok: true,
          summary: items.length ? `Loaded ${items.length} recent Canva designs.` : 'No recent Canva designs found.',
          items,
          latencyMs: Date.now() - startedAt,
        });
        return;
      }

      res.status(400).json({ ok: false, error: 'Unsupported provider action.' });
    } catch {
      res.status(502).json({ ok: false, error: 'Action request failed right now. Please try again.' });
    }
  });

  // Zero-API-key Studio Bridge: crafts optimized platform-specific prompt/brief + official verified launcher URL
  app.post('/api/plugins/studio-launch', rateLimit('plugins', 60), async (req: Request, res: Response) => {
    const startedAt = Date.now();
    try {
      const provider = String(req.body?.provider || '').toLowerCase();
      const idea = typeof req.body?.idea === 'string' ? req.body.idea.trim().slice(0, 600) : '';
      const templateType = typeof req.body?.templateType === 'string' ? req.body.templateType.trim().toLowerCase() : '';

      if (!idea || idea.length < 3) {
        res.status(400).json({ ok: false, error: 'Describe what you want to build or design first.' });
        return;
      }

      const VALID_PROVIDERS = ['lovable', 'bolt', 'v0', 'replit', 'canva', 'vercel', 'figma'] as const;
      if (!VALID_PROVIDERS.includes(provider as (typeof VALID_PROVIDERS)[number])) {
        res.status(400).json({ ok: false, error: 'Unsupported Studio Bridge provider.' });
        return;
      }

      const PROVIDER_SYSTEM: Record<string, string> = {
        lovable:
          'You are an expert Lovable app prompt architect. Write ONE crisp, structured build prompt (under 110 words) specifying layout, color palette, pages, responsive UX, interactive state, and data model so Lovable builds a polished full-stack app immediately. Output only the prompt text.',
        bolt:
          'You are an expert Bolt.new full-stack prompt engineer. Write ONE crisp, actionable prompt (under 110 words) specifying React + Vite + Tailwind structure, features, interactive state, and polished UI. Output only the prompt text.',
        v0:
          'You are an expert v0 by Vercel UI engineer. Write ONE crisp React + Tailwind component/page prompt (under 100 words) specifying visual hierarchy, palette, responsive grid, states, and micro-interactions. Output only the prompt text.',
        replit:
          'You are an expert Replit coding mentor. Write ONE concise project specification (under 100 words) detailing file structure, main interactive features, and clean visual styling so the user can paste it right into a new Replit workspace. Output only the text.',
        canva:
          'You are a senior Canva brand designer. Write a sharp design brief (under 110 words) with: Headline, Subheading, Layout sections, Color palette (hex codes), and Font pairing recommendation. Output only plain structured text.',
        vercel:
          'You are a Vercel deployment engineer. Write a crisp deployment checklist & vercel.json note (under 100 words) tailored to the user app. Output only plain text.',
        figma:
          'You are a Figma design systems lead. Write a crisp frame & token spec (under 100 words) with grid, spacing scale, color hex tokens, typography, and key components. Output only plain text.',
      };

      let prompt = idea;
      let aiEnhanced = false;
      try {
        const enhRes = await (ai.interactions.create as unknown as (
          p: Record<string, unknown>,
          opts?: { maxRetries?: number; timeout?: number },
        ) => Promise<unknown>)(
          {
            model: 'gemini-3.5-flash-lite',
            system_instruction: PROVIDER_SYSTEM[provider],
            input: [{ type: 'text', text: `User goal: ${idea}${templateType ? `\nTarget format: ${templateType}` : ''}` }],
            store: false,
          },
          { maxRetries: 0, timeout: 8000 },
        );
        const text = String((enhRes as unknown as { output_text?: string })?.output_text || '').trim();
        if (text.length >= 24) {
          prompt = text.slice(0, 2200);
          aiEnhanced = true;
        }
      } catch {
        // Fallback keeps launch working instantaneously even if AI is momentarily busy
        if (provider === 'lovable' || provider === 'bolt') {
          prompt = `Build a modern, polished, responsive web app for: ${idea}. Use a clean white, sky-blue, and deep-navy design system, smooth transitions, interactive state, mobile-friendly layout, and crisp typography.`;
        } else if (provider === 'v0') {
          prompt = `Create a responsive React + Tailwind UI for: ${idea}. Clean spacing, strong visual hierarchy, interactive controls, subtle borders, and accessible contrast in both light and dark modes.`;
        } else if (provider === 'canva') {
          prompt = `Design Brief for ${idea} — Format: ${templateType || 'Poster'}. Palette: Deep Navy #0B1B3B, Sky Blue #0284C7, Crisp White #FFFFFF. Bold headline, clean subtext, balanced visual focal area, and clear call-to-action.`;
        }
      }

      const CANVA_MAP: Record<string, string> = {
        posters: 'posters',
        presentations: 'presentations',
        thumbnails: 'youtube-thumbnails',
        instagram: 'instagram-posts',
        logos: 'logos',
        flyers: 'flyers',
      };
      const REPLIT_MAP: Record<string, string> = {
        html: 'html',
        python3: 'python3',
        nodejs: 'nodejs',
        react: 'reactjs',
      };

      let launchUrl = 'https://lovable.dev/';
      let launchNote = 'Opens Lovable with your prompt pre-filled in the input box.';
      if (provider === 'lovable') {
        // Official Lovable Build with URL fragment format
        launchUrl = `https://lovable.dev/#prompt=${encodeURIComponent(prompt.slice(0, 3500))}`;
        launchNote = 'Opens Lovable with your prompt pre-filled (review & hit Send to build).';
      } else if (provider === 'bolt') {
        launchUrl = `https://bolt.new/?prompt=${encodeURIComponent(prompt.slice(0, 3500))}`;
        launchNote = 'Opens Bolt.new with your prompt pre-loaded directly in the URL.';
      } else if (provider === 'v0') {
        launchUrl = 'https://v0.dev/chat';
        launchNote = 'Copy your tailored UI prompt and paste straight into v0.';
      } else if (provider === 'replit') {
        const lang = REPLIT_MAP[templateType] || 'html';
        launchUrl = `https://replit.com/new/${lang}`;
        launchNote = `Opens a fresh ${lang.toUpperCase()} workspace on Replit — paste your brief or generated code.`;
      } else if (provider === 'canva') {
        const cat = CANVA_MAP[templateType] || 'posters';
        launchUrl = `https://www.canva.com/create/${cat}/`;
        launchNote = `Opens Canva's ${cat.replace('-', ' ')} creator — paste your headline, layout & color hex brief.`;
      } else if (provider === 'vercel') {
        launchUrl = 'https://vercel.com/new';
        launchNote = 'Opens Vercel New Project importer with your deployment checklist ready.';
      } else if (provider === 'figma') {
        launchUrl = 'https://www.figma.com/files/recent';
        launchNote = 'Opens Figma workspace with your frame & design token spec ready to copy.';
      }

      res.json({
        ok: true,
        provider,
        prompt,
        launchUrl,
        launchNote,
        aiEnhanced,
        latencyMs: Date.now() - startedAt,
      });
    } catch {
      res.status(500).json({ ok: false, error: 'Could not prepare Studio Bridge launch right now.' });
    }
  });

  // Helper to resolve public HTTPS origin for URL preview meta tags (respects custom domains like etheris.ai.studio)
  const getPreviewOrigin = (req: Request): string => {
    const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    const isValidHost = /^[a-z0-9.-]+(:\d+)?$/i.test(rawHost);
    const isLocal = /^(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?$/i.test(rawHost);
    if (isValidHost && !isLocal) {
      return `https://${rawHost}`;
    }
    return getSafeRequestOrigin(req);
  };

  // Helper to inject unique SEO metadata & social URL preview cards per public page
  const ROUTE_META: Record<string, { path: string; title: string; ogTitle: string; description: string }> = {
    '/': {
      path: '/',
      title: 'Aurai AI – Smart AI Assistant, Research, Coding & Live Plugins',
      ogTitle: 'Aurai AI – Smart Research, Reasoning, Coding & Live Plugins',
      description:
        'Aurai AI by Rohit Roy: ChatGPT-style @plugins (GitHub, Lovable, Canva, Vercel, Figma, Wikipedia), realistic AI answers, colorful interactive HTML coding, HD dictation & keyless AI image creation.',
    },
    '/plugins': {
      path: '/plugins',
      title: 'Aurai AI Plugins & App Marketplace – Connect GitHub, Canva, Vercel & More',
      ogTitle: 'Aurai AI Plugin Marketplace – Connect Live Apps & Studio Builders',
      description:
        'Discover and connect 100+ AI tools and live plugins in Aurai AI: GitHub, Wikipedia, Weather, arXiv, Stack Overflow, Canva, Figma, Vercel, Lovable, Bolt.new, Replit, and custom webhooks.',
    },
    '/plans': {
      path: '/plans',
      title: 'Aurai AI Plans & Pricing – Free, Plus (₹150) & Pro (₹450)',
      ogTitle: 'Aurai AI Plans – Free 5K Daily Capacity, Plus & Pro Access',
      description:
        'Start free with 5,000 daily messages and keyless image design, or upgrade to Aurai Plus (₹150/mo) and Pro (₹450/mo) for Helium, Hydrogen, Carbon & Neon.',
    },
  };

  const escapeHtmlAttr = (val: string) =>
    val.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const injectRouteMeta = (html: string, req: Request, routePath: string) => {
    const meta = ROUTE_META[routePath] || ROUTE_META['/'];
    const origin = getPreviewOrigin(req);
    const domain = origin.replace(/^https?:\/\//i, '');
    const canonicalUrl = `${origin}${meta.path}`;
    const ogCardUrl = `${origin}/og-card.jpg`;
    return html
      .replace(/https:\/\/ais-[a-z0-9-]+\.[a-z0-9.-]+\.run\.app/gi, origin)
      .replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtmlAttr(meta.title)}</title>`)
      .replace(
        /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i,
        `<meta name="description" content="${escapeHtmlAttr(meta.description)}" />`,
      )
      .replace(/<link rel="canonical" href="[^"]*"\s*\/?>/i, `<link rel="canonical" href="${escapeHtmlAttr(canonicalUrl)}" />`)
      .replace(/<meta property="og:url" content="[^"]*"\s*\/?>/i, `<meta property="og:url" content="${escapeHtmlAttr(canonicalUrl)}" />`)
      .replace(/<meta property="og:title" content="[^"]*"\s*\/?>/i, `<meta property="og:title" content="${escapeHtmlAttr(meta.ogTitle)}" />`)
      .replace(
        /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i,
        `<meta property="og:description" content="${escapeHtmlAttr(meta.description)}" />`,
      )
      .replace(/<meta property="og:image" content="[^"]*"\s*\/?>/i, `<meta property="og:image" content="${escapeHtmlAttr(ogCardUrl)}" />`)
      .replace(/<meta property="og:image:secure_url" content="[^"]*"\s*\/?>/i, `<meta property="og:image:secure_url" content="${escapeHtmlAttr(ogCardUrl)}" />`)
      .replace(/<meta property="og:image:width" content="[^"]*"\s*\/?>/i, `<meta property="og:image:width" content="1200" />`)
      .replace(/<meta property="og:image:height" content="[^"]*"\s*\/?>/i, `<meta property="og:image:height" content="630" />`)
      .replace(/<link rel="image_src" href="[^"]*"\s*\/?>/i, `<link rel="image_src" href="${escapeHtmlAttr(ogCardUrl)}" />`)
      .replace(/<meta itemprop="name" content="[^"]*"\s*\/?>/i, `<meta itemprop="name" content="${escapeHtmlAttr(meta.ogTitle)}" />`)
      .replace(/<meta itemprop="description" content="[^"]*"\s*\/?>/i, `<meta itemprop="description" content="${escapeHtmlAttr(meta.description)}" />`)
      .replace(/<meta itemprop="image" content="[^"]*"\s*\/?>/i, `<meta itemprop="image" content="${escapeHtmlAttr(ogCardUrl)}" />`)
      .replace(/<meta name="twitter:domain" content="[^"]*"\s*\/?>/i, `<meta name="twitter:domain" content="${escapeHtmlAttr(domain)}" />`)
      .replace(/<meta name="twitter:url" content="[^"]*"\s*\/?>/i, `<meta name="twitter:url" content="${escapeHtmlAttr(canonicalUrl)}" />`)
      .replace(/<meta name="twitter:title" content="[^"]*"\s*\/?>/i, `<meta name="twitter:title" content="${escapeHtmlAttr(meta.ogTitle)}" />`)
      .replace(
        /<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/?>/i,
        `<meta name="twitter:description" content="${escapeHtmlAttr(meta.description)}" />`,
      )
      .replace(/<meta name="twitter:image" content="[^"]*"\s*\/?>/i, `<meta name="twitter:image" content="${escapeHtmlAttr(ogCardUrl)}" />`);
  };

  // Dynamic SEO Sitemap & Robots matching live custom/preview origin (e.g. etheris.ai.studio)
  app.get('/sitemap.xml', (req: Request, res: Response) => {
    const origin = getPreviewOrigin(req);
    const today = new Date().toISOString().slice(0, 10);
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
  <url>
    <loc>${origin}/</loc>
    <lastmod>${today}</lastmod>
    <changefreq>daily</changefreq>
    <priority>1.0</priority>
    <image:image>
      <image:loc>${origin}/og-card.jpg</image:loc>
      <image:title>Aurai AI – Smart Research, Reasoning, Coding &amp; Live Plugins</image:title>
    </image:image>
  </url>
  <url>
    <loc>${origin}/plugins</loc>
    <lastmod>${today}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.9</priority>
  </url>
  <url>
    <loc>${origin}/plans</loc>
    <lastmod>${today}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
  </url>
</urlset>`;
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.status(200).send(xml);
  });

  app.get('/robots.txt', (req: Request, res: Response) => {
    const origin = getPreviewOrigin(req);
    const txt = `User-agent: *
Allow: /
Allow: /plugins
Allow: /plans
Disallow: /api/
Disallow: /admin

Sitemap: ${origin}/sitemap.xml
`;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.status(200).send(txt);
  });

  // PWA Web App Manifest & Service Worker routes (proper MIME types & headers in dev + prod)
  const servePwaManifest = (_req: Request, res: Response) => {
    const prodPath = path.resolve(__dirname, 'dist', 'manifest.webmanifest');
    const pubPath = path.resolve(__dirname, 'public', 'manifest.webmanifest');
    const targetPath = isProduction && fs.existsSync(prodPath) ? prodPath : pubPath;
    if (fs.existsSync(targetPath)) {
      res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.status(200).sendFile(targetPath);
      return;
    }
    res.status(200).set({ 'Content-Type': 'application/manifest+json; charset=utf-8' }).json({
      id: '/',
      name: 'Aurai AI',
      short_name: 'Aurai',
      start_url: '/',
      scope: '/',
      display: 'standalone',
      orientation: 'any',
      theme_color: '#050914',
      background_color: '#050914',
      icons: [
        { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    });
  };
  app.get('/manifest.webmanifest', servePwaManifest);
  app.get('/manifest.json', servePwaManifest);

  const DEV_SW_SCRIPT = `/* Aurai AI classic service worker (dev & universal browser installability) */
const CACHE_NAME = 'aurai-shell-v1';
const CORE_ASSETS = ['/manifest.webmanifest', '/icon-192.png', '/icon-512.png', '/icon-maskable-512.png', '/apple-touch-icon.png', '/favicon.png', '/icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS).catch(() => {})).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/@vite/') || url.pathname.startsWith('/src/') || url.pathname.startsWith('/node_modules/')) {
    return;
  }
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(() => caches.match('/') || new Response('Offline — please reconnect to load Aurai AI.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }))
    );
    return;
  }
  if (CORE_ASSETS.includes(url.pathname)) {
    event.respondWith(
      caches.match(req).then((cached) => cached || fetch(req).then((res) => {
        if (res && res.ok) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, clone)).catch(() => {});
        }
        return res;
      }))
    );
  }
});
`;

  app.get('/sw.js', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Service-Worker-Allowed', '/');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    const prodSwPath = path.resolve(__dirname, 'dist', 'sw.js');
    if (isProduction && fs.existsSync(prodSwPath)) {
      res.status(200).sendFile(prodSwPath);
      return;
    }
    res.status(200).send(DEV_SW_SCRIPT);
  });

  // Redirect removed /preview route permanently to home
  app.get('/preview', (_req: Request, res: Response) => {
    res.redirect(301, '/');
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
    const seoRoutes = ['/', '/plugins', '/plans'];
    for (const routePath of seoRoutes) {
      app.get(routePath, async (req: Request, res: Response, next: NextFunction) => {
        try {
          const rawHtml = fs.readFileSync(path.resolve(__dirname, 'index.html'), 'utf-8');
          const transformed = await vite.transformIndexHtml(req.originalUrl, injectRouteMeta(rawHtml, req, routePath));
          const finalHtml = /rel=["']manifest["']/i.test(transformed)
            ? transformed
            : transformed.replace('</head>', '  <link rel="manifest" href="/manifest.webmanifest" />\n  </head>');
          res.status(200).set({ 'Content-Type': 'text/html; charset=utf-8' }).end(finalHtml);
        } catch (err) {
          next(err);
        }
      });
    }
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir, { index: false }));
    const seoRoutes = ['/', '/plugins', '/plans'];
    for (const routePath of seoRoutes) {
      app.get(routePath, (req: Request, res: Response) => {
        try {
          const rawHtml = fs.readFileSync(path.join(distDir, 'index.html'), 'utf-8');
          res.status(200).set({ 'Content-Type': 'text/html; charset=utf-8' }).end(injectRouteMeta(rawHtml, req, routePath));
        } catch {
          res.sendFile(path.join(distDir, 'index.html'));
        }
      });
    }
    app.get('*', (req: Request, res: Response) => {
      try {
        const rawHtml = fs.readFileSync(path.join(distDir, 'index.html'), 'utf-8');
        res.status(200).set({ 'Content-Type': 'text/html; charset=utf-8' }).end(injectRouteMeta(rawHtml, req, '/'));
      } catch {
        res.sendFile(path.join(distDir, 'index.html'));
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Aurai AI server listening on http://localhost:${PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
