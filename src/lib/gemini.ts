import { GoogleGenAI } from '@google/genai';

export const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: { 'User-Agent': 'aistudio-build' },
  },
});

export const DEFAULT_MODEL_CONFIGS = [
  {
    modelId: 'gemini-helium',
    displayName: 'Aetheris Helium',
    description: 'Balanced everyday intelligence with Web Search and Maps grounding.',
    tier: 'standard',
    enabled: true,
    dailyLimit: 1000,
    supportsThinking: false,
    supportsVision: true,
    supportsSearch: true,
    supportsMaps: true,
  },
  {
    modelId: 'gemini-3.5-flash-lite',
    displayName: 'Aetheris Flash Lite',
    description: 'Ultra low-latency responses for quick drafts and rapid Q&A.',
    tier: 'fast',
    enabled: true,
    dailyLimit: 2000,
    supportsThinking: false,
    supportsVision: true,
    supportsSearch: true,
    supportsMaps: false,
  },
  {
    modelId: 'gemini-3.5-flash',
    displayName: 'Gemini 3.5 Flash',
    description: 'Strong free-tier model for reasoning, coding, research, and general tasks.',
    tier: 'standard',
    enabled: true,
    dailyLimit: 1500,
    supportsThinking: true,
    supportsVision: true,
    supportsSearch: true,
    supportsMaps: false,
  },
  {
    modelId: 'gemini-3.1-flash-lite',
    displayName: 'Gemini 3.1 Flash Lite (Classic)',
    description: 'Reliable previous-generation lightweight model for fast everyday answers.',
    tier: 'fast',
    enabled: true,
    dailyLimit: 2000,
    supportsThinking: false,
    supportsVision: true,
    supportsSearch: true,
    supportsMaps: false,
  },
  {
    modelId: 'gemini-4-hydrogen',
    displayName: 'Aetheris Hydrogen',
    description: 'Fast next-gen Gemini 4 model balancing speed, coding, and reasoning.',
    tier: 'standard',
    enabled: true,
    dailyLimit: 1000,
    supportsThinking: true,
    supportsVision: true,
    supportsSearch: true,
    supportsMaps: false,
  },
  {
    modelId: 'gemini-4-neon',
    displayName: 'Aetheris Neon',
    description: 'Complex engineering, coding, math, and multi-step analysis (auto-routes cleanly on Free Tier).',
    tier: 'standard',
    enabled: true,
    dailyLimit: 400,
    supportsThinking: true,
    supportsVision: true,
    supportsSearch: true,
    supportsMaps: false,
  },
  {
    modelId: 'gemini-4-argon',
    displayName: 'Aetheris Argon (Reasoning)',
    description: 'Balanced long-horizon reasoning for architecture and synthesis (auto-routes cleanly on Free Tier).',
    tier: 'standard',
    enabled: true,
    dailyLimit: 300,
    supportsThinking: true,
    supportsVision: true,
    supportsSearch: true,
    supportsMaps: false,
  },
  {
    modelId: 'gemini-4-carbon',
    displayName: 'Aetheris Carbon (Thinking)',
    description: 'Maximum deep reasoning with High Thinking enabled (auto-routes cleanly on Free Tier).',
    tier: 'standard',
    enabled: true,
    dailyLimit: 250,
    supportsThinking: true,
    supportsVision: true,
    supportsSearch: true,
    supportsMaps: false,
  },
  {
    modelId: 'deep-research-preview-04-2026',
    displayName: 'Deep Research Agent',
    description: 'Fast, interactive multi-step web research with live progress and cited findings.',
    tier: 'paid',
    enabled: true,
    dailyLimit: 100,
    supportsThinking: true,
    supportsVision: true,
    supportsSearch: true,
    supportsMaps: false,
  },
  {
    modelId: 'deep-research-max-preview-04-2026',
    displayName: 'Deep Research Max Agent',
    description: 'Maximum exhaustiveness autonomous research agent for deep technical briefs.',
    tier: 'paid',
    enabled: true,
    dailyLimit: 60,
    supportsThinking: true,
    supportsVision: true,
    supportsSearch: true,
    supportsMaps: false,
  },
];

export function formatGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err ?? 'Unknown AI error');
  const lower = raw.toLowerCase();
  if (lower.includes('api_key_invalid') || lower.includes('permission_denied') || lower.includes('403')) {
    return {
      status: 403,
      message: 'API access denied. Please verify your Gemini API key in Settings > Secrets.',
    };
  }
  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return {
      status: 429,
      message:
        'This model requires a paid tier or higher quota. You can switch to Aetheris Helium / Flash Lite or select a billing-enabled API key in Settings > Secrets.',
    };
  }
  if (lower.includes('not_found') || lower.includes('404')) {
    return {
      status: 404,
      message:
        'The requested model is unavailable on your current API tier. Try Aetheris Helium or Flash Lite.',
    };
  }
  return {
    status: 500,
    message: raw.slice(0, 280),
  };
}
