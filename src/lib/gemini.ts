import { GoogleGenAI } from '@google/genai';

export const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: { 'User-Agent': 'aistudio-build' },
  },
});

// Audio transcription requires v1beta (@google/genai 3.0+ defaults to v1).
export const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: { 'User-Agent': 'aistudio-build' },
  },
});

export type SubscriptionPlan = 'free' | 'plus' | 'pro';

export interface PlanDefinition {
  id: SubscriptionPlan;
  name: string;
  priceInr: number;
  billingCycle: 'forever' | 'month';
  tagline: string;
  features: string[];
  models: Array<{ modelId: string; displayName: string; highlight?: string }>;
}

export const SUBSCRIPTION_PLANS: Record<SubscriptionPlan, PlanDefinition> = {
  free: {
    id: 'free',
    name: 'Free',
    priceInr: 0,
    billingCycle: 'forever',
    tagline: 'Fast everyday AI chat, coding, search, and image design.',
    features: [
      'Aetheris Flash Lite, 3 Flash, 3.1 Flash Lite & 3.5 Flash',
      'Up to 5,000 daily messages across Free models + keyless image design',
      'Reasoning, Coding, Study, Search, Maps & Plugins',
      'Web Speech voice input & cloud-synced conversations',
    ],
    models: [
      { modelId: 'gemini-3.5-flash-lite', displayName: 'Aetheris Flash Lite' },
      { modelId: 'gemini-3-flash-preview', displayName: 'Aetheris 3 Flash' },
      { modelId: 'gemini-3.1-flash-lite', displayName: 'Aetheris 3.1 Flash Lite' },
      { modelId: 'gemini-3.5-flash', displayName: 'Aetheris 3.5 Flash' },
    ],
  },
  plus: {
    id: 'plus',
    name: 'Plus',
    priceInr: 150,
    billingCycle: 'month',
    tagline: 'Unlock Helium & Hydrogen for smarter daily speed and reasoning.',
    features: [
      'Everything in Free + 10,000 daily Plus messages',
      'Aetheris Helium — balanced speed & deep insight',
      'Aetheris Hydrogen — high-depth analytical workflows',
      '300 daily Deep Research runs & priority routing',
    ],
    models: [
      { modelId: 'gemini-helium', displayName: 'Aetheris Helium', highlight: 'Plus' },
      { modelId: 'gemini-4-hydrogen', displayName: 'Aetheris Hydrogen', highlight: 'Plus' },
    ],
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    priceInr: 450,
    billingCycle: 'month',
    tagline: 'Full flagship access including Carbon & Neon for maximum intelligence.',
    features: [
      'Everything in Plus (includes Helium & Hydrogen)',
      'Aetheris Carbon & Neon — flagship reasoning & coding',
      '25,000 daily Pro messages + 200 Deep Research Max runs',
      'Highest throughput headroom & priority fallback reliability',
    ],
    models: [
      { modelId: 'gemini-4-carbon', displayName: 'Aetheris Carbon', highlight: 'Pro' },
      { modelId: 'gemini-4-neon', displayName: 'Aetheris Neon', highlight: 'Pro' },
    ],
  },
};

export const PLAN_RANK: Record<SubscriptionPlan, number> = {
  free: 0,
  plus: 1,
  pro: 2,
};

export const DEFAULT_MODEL_CONFIGS = [
  {
    modelId: 'gemini-3.5-flash-lite',
    displayName: 'Aetheris Flash Lite',
    description: 'Fast everyday responses with Reasoning, Coding, Search, Maps, and Design modes.',
    tier: 'fast',
    requiredPlan: 'free' as SubscriptionPlan,
    enabled: true,
    dailyLimit: 5000,
    supportsThinking: true,
    supportsVision: true,
    supportsSearch: true,
    supportsMaps: true,
  },
  {
    modelId: 'gemini-3-flash-preview',
    displayName: 'Aetheris 3 Flash',
    description: 'Fast, reliable reasoning model for coding, study, and analysis.',
    tier: 'standard',
    requiredPlan: 'free' as SubscriptionPlan,
    enabled: true,
    dailyLimit: 4000,
    supportsThinking: true,
    supportsVision: true,
    supportsSearch: true,
    supportsMaps: true,
  },
  {
    modelId: 'gemini-3.1-flash-lite',
    displayName: 'Aetheris 3.1 Flash Lite',
    description: 'Ultra-fast lightweight model for instant Q&A and everyday drafts.',
    tier: 'fast',
    requiredPlan: 'free' as SubscriptionPlan,
    enabled: true,
    dailyLimit: 5000,
    supportsThinking: true,
    supportsVision: true,
    supportsSearch: true,
    supportsMaps: false,
  },
  {
    modelId: 'gemini-3.5-flash',
    displayName: 'Aetheris 3.5 Flash',
    description: 'General-purpose model (auto-switches to Aetheris 3 Flash if busy).',
    tier: 'standard',
    requiredPlan: 'free' as SubscriptionPlan,
    enabled: true,
    dailyLimit: 4000,
    supportsThinking: true,
    supportsVision: true,
    supportsSearch: true,
    supportsMaps: true,
  },
  {
    modelId: 'gemini-helium',
    displayName: 'Aetheris Helium',
    description: 'Plus model — crisp multimodal reasoning, writing, and everyday speed.',
    tier: 'paid',
    requiredPlan: 'plus' as SubscriptionPlan,
    enabled: true,
    dailyLimit: 10000,
    supportsThinking: true,
    supportsVision: true,
    supportsSearch: true,
    supportsMaps: true,
  },
  {
    modelId: 'gemini-4-hydrogen',
    displayName: 'Aetheris Hydrogen',
    description: 'Plus model — deep multi-step problem solving, study, and research synthesis.',
    tier: 'paid',
    requiredPlan: 'plus' as SubscriptionPlan,
    enabled: true,
    dailyLimit: 10000,
    supportsThinking: true,
    supportsVision: true,
    supportsSearch: true,
    supportsMaps: true,
  },
  {
    modelId: 'gemini-4-carbon',
    displayName: 'Aetheris Carbon',
    description: 'Pro model — maximum reasoning depth for debugging, math, proofs, and architecture.',
    tier: 'paid',
    requiredPlan: 'pro' as SubscriptionPlan,
    enabled: true,
    dailyLimit: 25000,
    supportsThinking: true,
    supportsVision: true,
    supportsSearch: true,
    supportsMaps: true,
  },
  {
    modelId: 'gemini-4-neon',
    displayName: 'Aetheris Neon',
    description: 'Pro flagship model — complex coding, STEM, analysis, and multi-turn engineering.',
    tier: 'paid',
    requiredPlan: 'pro' as SubscriptionPlan,
    enabled: true,
    dailyLimit: 25000,
    supportsThinking: true,
    supportsVision: true,
    supportsSearch: true,
    supportsMaps: true,
  },
  {
    modelId: 'deep-research-preview-04-2026',
    displayName: 'Aetheris Deep Research Agent',
    description: 'Fast, interactive multi-step web research with live progress and cited findings.',
    tier: 'paid',
    requiredPlan: 'plus' as SubscriptionPlan,
    enabled: true,
    dailyLimit: 300,
    supportsThinking: true,
    supportsVision: true,
    supportsSearch: true,
    supportsMaps: false,
  },
  {
    modelId: 'deep-research-max-preview-04-2026',
    displayName: 'Aetheris Deep Research Max Agent',
    description: 'Maximum exhaustiveness autonomous research agent for deep technical briefs.',
    tier: 'paid',
    requiredPlan: 'pro' as SubscriptionPlan,
    enabled: true,
    dailyLimit: 200,
    supportsThinking: true,
    supportsVision: true,
    supportsSearch: true,
    supportsMaps: false,
  },
];

export const MODEL_REQUIRED_PLAN: Record<string, SubscriptionPlan> = Object.fromEntries(
  DEFAULT_MODEL_CONFIGS.map((m) => [m.modelId, m.requiredPlan]),
);

export function getRequiredPlanForModel(modelId: string): SubscriptionPlan {
  return MODEL_REQUIRED_PLAN[modelId] || 'free';
}

export function canAccessModel(userPlan: SubscriptionPlan, modelId: string): boolean {
  const required = getRequiredPlanForModel(modelId);
  return (PLAN_RANK[userPlan] ?? 0) >= (PLAN_RANK[required] ?? 0);
}

// Only truly discontinued/unsupported model IDs remain retired
export const RETIRED_MODEL_IDS = [
  'gemini-4-argon',
  'gemini-nano-banana-3',
] as const;

export const RETIRED_MODEL_SET = new Set<string>(RETIRED_MODEL_IDS);

export const ACTIVE_CHAT_MODEL_IDS = [
  'gemini-3.5-flash-lite',
  'gemini-3-flash-preview',
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash',
  'gemini-helium',
  'gemini-4-hydrogen',
  'gemini-4-carbon',
  'gemini-4-neon',
] as const;

export function formatGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err ?? 'Unknown AI error');
  const lower = raw.toLowerCase();
  if (lower.includes('api_key_invalid') || lower.includes('permission_denied') || lower.includes('403')) {
    return {
      status: 403,
      message: 'API access denied. Please verify your Gemini API key in Settings > Secrets.',
    };
  }
  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota') || lower.includes('rate limit')) {
    return {
      status: 429,
      message:
        'This model requires a paid tier or higher quota. Switch to Aetheris Flash Lite or Aetheris 3 Flash, or select a billing-enabled API key in Settings > Secrets.',
    };
  }
  if (lower.includes('not_found') || lower.includes('404')) {
    return {
      status: 404,
      message:
        'The requested model is unavailable on your current API tier. Try Aetheris Flash Lite or Aetheris 3 Flash.',
    };
  }
  if (
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('aborted') ||
    lower.includes('deadline_exceeded') ||
    lower.includes('504')
  ) {
    return {
      status: 504,
      message:
        'The model took too long to respond. Please retry or switch to Aetheris Flash Lite for faster replies.',
    };
  }
  if (
    lower.includes('503') ||
    lower.includes('502') ||
    lower.includes('unavailable') ||
    lower.includes('overloaded') ||
    lower.includes('high demand') ||
    lower.includes('econnreset') ||
    lower.includes('fetch failed') ||
    lower.includes('socket hang up')
  ) {
    return {
      status: 503,
      message: 'The AI service is temporarily busy. Please try again in a moment.',
    };
  }
  return {
    status: 500,
    message: raw.slice(0, 280),
  };
}
