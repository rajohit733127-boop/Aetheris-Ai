export type BuiltInPluginId =
  | 'weather'
  | 'wikipedia'
  | 'dictionary'
  | 'currency'
  | 'url-reader'
  | 'calculator'
  | 'github'
  | 'gitlab'
  | 'stackoverflow'
  | 'arxiv'
  | 'huggingface'
  | 'openrouter'
  | 'youtube'
  | 'hackernews'
  | 'worldtime'
  | 'books'
  | 'holidays'
  | 'packages'
  | 'countries';

export type PluginCategory =
  | 'Live Data'
  | 'Knowledge'
  | 'Developer'
  | 'Study'
  | 'Finance'
  | 'Productivity';

export interface CustomWebhookPlugin {
  id: string;
  name: string;
  description: string;
  endpointUrl: string;
  method: 'GET' | 'POST';
  triggerKeyword?: string;
  authHeaderName?: string;
  authHeaderValue?: string;
  enabled: boolean;
  createdAt: string;
}

export interface PluginState {
  enabledBuiltIns: BuiltInPluginId[];
  customPlugins: CustomWebhookPlugin[];
}

export interface BuiltInPluginMeta {
  id: BuiltInPluginId;
  name: string;
  developer: string;
  category: PluginCategory;
  tagline: string;
  examplePrompt: string;
  actionPrompts: string[];
  keyless: true;
  accent: string;
  featured?: boolean;
}

export interface AppConnectorTemplate {
  id: string;
  name: string;
  description: string;
  method: 'GET' | 'POST';
  placeholderUrl: string;
  triggerKeyword: string;
  authHeaderName?: string;
  accent: string;
}

export const APP_CONNECTOR_TEMPLATES: AppConnectorTemplate[] = [
  {
    id: 'zapier',
    name: 'Zapier',
    description: 'Trigger 6,000+ apps (Gmail, Sheets, Calendar, Notion) via Zapier Catch Hook.',
    method: 'POST',
    placeholderUrl: 'https://hooks.zapier.com/hooks/catch/123456/abcdef/',
    triggerKeyword: 'zap',
    accent: 'from-orange-500 to-amber-500',
  },
  {
    id: 'make',
    name: 'Make.com',
    description: 'Connect automated multi-step scenarios and Google Workspace flows.',
    method: 'POST',
    placeholderUrl: 'https://hook.eu1.make.com/your-scenario-webhook',
    triggerKeyword: 'make',
    accent: 'from-fuchsia-500 to-violet-600',
  },
  {
    id: 'n8n',
    name: 'n8n Workflow',
    description: 'Run your own custom AI automations, databases, and bots from chat.',
    method: 'POST',
    placeholderUrl: 'https://your-n8n-host.com/webhook/aetheris',
    triggerKeyword: 'workflow',
    authHeaderName: 'X-API-Key',
    accent: 'from-rose-500 to-pink-600',
  },
  {
    id: 'slack',
    name: 'Slack',
    description: 'Post summaries, notes, or task updates directly into a Slack channel.',
    method: 'POST',
    placeholderUrl: 'https://hooks.slack.com/services/T000/B000/XXXX',
    triggerKeyword: 'slack',
    accent: 'from-emerald-500 to-teal-600',
  },
  {
    id: 'discord',
    name: 'Discord',
    description: 'Send formatted updates, quizzes, or code snippets to any Discord server.',
    method: 'POST',
    placeholderUrl: 'https://discord.com/api/webhooks/ID/TOKEN',
    triggerKeyword: 'discord',
    accent: 'from-indigo-500 to-blue-600',
  },
  {
    id: 'custom-rest',
    name: 'Custom REST API',
    description: 'Connect any public HTTPS JSON endpoint with optional Bearer/API key auth.',
    method: 'GET',
    placeholderUrl: 'https://api.example.com/v1/search',
    triggerKeyword: '',
    authHeaderName: 'Authorization',
    accent: 'from-sky-500 to-cyan-500',
  },
];

export const BUILT_IN_PLUGINS: BuiltInPluginMeta[] = [
  {
    id: 'weather',
    name: 'Open-Meteo Weather',
    developer: 'Aetheris Built-In',
    category: 'Live Data',
    tagline: 'Real-time temperature, humidity, wind, feels-like, and daily range for any city.',
    examplePrompt: 'What is the weather in Kolkata right now?',
    actionPrompts: ['Weather in Kolkata', 'Weather in New Delhi', 'Forecast for Tokyo'],
    keyless: true,
    accent: 'from-sky-500 to-cyan-400',
    featured: true,
  },
  {
    id: 'github',
    name: 'GitHub Explorer',
    developer: 'Aetheris Built-In',
    category: 'Developer',
    tagline: 'Search live open-source repositories, stars, languages, and project descriptions.',
    examplePrompt: 'Search GitHub repositories for react tailwind dashboard',
    actionPrompts: ['GitHub repos for nextjs starter', 'GitHub repos for python game engine'],
    keyless: true,
    accent: 'from-slate-700 to-indigo-600',
    featured: true,
  },
  {
    id: 'wikipedia',
    name: 'Wikipedia',
    developer: 'Aetheris Built-In',
    category: 'Knowledge',
    tagline: 'Verified encyclopedia summaries, timelines, and source links straight from Wikipedia.',
    examplePrompt: 'Tell me about Chandrayaan-3 from Wikipedia',
    actionPrompts: ['Wikipedia Chandrayaan-3', 'Wikipedia Quantum Mechanics'],
    keyless: true,
    accent: 'from-indigo-500 to-blue-500',
    featured: true,
  },
  {
    id: 'packages',
    name: 'npm & PyPI Finder',
    developer: 'Aetheris Built-In',
    category: 'Developer',
    tagline: 'Look up exact latest package versions, descriptions, and install commands on npm or PyPI.',
    examplePrompt: 'Check npm package lucide-react',
    actionPrompts: ['Check npm package framer-motion', 'Check pypi package fastapi'],
    keyless: true,
    accent: 'from-red-500 to-orange-500',
    featured: true,
  },
  {
    id: 'currency',
    name: 'Currency Exchange',
    developer: 'Aetheris Built-In',
    category: 'Finance',
    tagline: 'Live foreign exchange conversions across INR, USD, EUR, GBP, JPY, AED, BDT, and more.',
    examplePrompt: 'Convert 150 USD to INR',
    actionPrompts: ['Convert 100 USD to INR', 'Convert 50 EUR to INR'],
    keyless: true,
    accent: 'from-emerald-500 to-teal-500',
  },
  {
    id: 'worldtime',
    name: 'World Clock',
    developer: 'Aetheris Built-In',
    category: 'Productivity',
    tagline: 'Accurate current local time, date, and timezone offset for any city on Earth.',
    examplePrompt: 'What time is it in London right now?',
    actionPrompts: ['Time in Tokyo', 'Current time in New York'],
    keyless: true,
    accent: 'from-blue-600 to-violet-500',
  },
  {
    id: 'dictionary',
    name: 'Dictionary & Vocab',
    developer: 'Aetheris Built-In',
    category: 'Study',
    tagline: 'Live definitions, phonetics, parts of speech, synonyms, and real example sentences.',
    examplePrompt: 'Define the word "ephemeral" with examples',
    actionPrompts: ['Define serendipity', 'Meaning of resilient'],
    keyless: true,
    accent: 'from-violet-500 to-purple-500',
  },
  {
    id: 'hackernews',
    name: 'Hacker News',
    developer: 'Aetheris Built-In',
    category: 'Developer',
    tagline: 'Search live tech news, developer discussions, and trending launches from Hacker News.',
    examplePrompt: 'Hacker News stories about AI web apps',
    actionPrompts: ['Hacker News latest AI news', 'Hacker News Rust programming'],
    keyless: true,
    accent: 'from-amber-500 to-orange-600',
  },
  {
    id: 'books',
    name: 'Open Library Books',
    developer: 'Aetheris Built-In',
    category: 'Study',
    tagline: 'Discover real books, authors, publish years, and reading suggestions via Open Library.',
    examplePrompt: 'Find books about astrophysics on Open Library',
    actionPrompts: ['Find books by Carl Sagan', 'Search books on Python programming'],
    keyless: true,
    accent: 'from-teal-500 to-emerald-600',
  },
  {
    id: 'countries',
    name: 'Country Atlas',
    developer: 'Aetheris Built-In',
    category: 'Knowledge',
    tagline: 'Live capital, population, languages, currencies, and region facts for any country.',
    examplePrompt: 'Country facts about Japan',
    actionPrompts: ['Country info for India', 'Country facts about France'],
    keyless: true,
    accent: 'from-cyan-500 to-blue-600',
  },
  {
    id: 'holidays',
    name: 'Public Holidays',
    developer: 'Aetheris Built-In',
    category: 'Productivity',
    tagline: 'Look up official public holidays for India, US, UK, Japan, and 100+ countries.',
    examplePrompt: 'Public holidays in US for 2026',
    actionPrompts: ['Public holidays in GB for 2026', 'Public holidays in JP for 2026'],
    keyless: true,
    accent: 'from-pink-500 to-rose-500',
  },
  {
    id: 'url-reader',
    name: 'Web Link Reader',
    developer: 'Aetheris Built-In',
    category: 'Productivity',
    tagline: 'Paste any public HTTPS link in chat so Aetheris can read, analyze, and summarize it.',
    examplePrompt: 'Summarize https://example.com',
    actionPrompts: ['Summarize https://example.com'],
    keyless: true,
    accent: 'from-amber-500 to-yellow-500',
  },
  {
    id: 'calculator',
    name: 'Exact Calculator',
    developer: 'Aetheris Built-In',
    category: 'Study',
    tagline: 'Deterministic arithmetic solver for expressions in your message—zero guessing.',
    examplePrompt: 'Calculate (145 * 18) + 275 / 5',
    actionPrompts: ['Calculate (145 * 18) + 275 / 5', 'Calculate 2^12 - 512'],
    keyless: true,
    accent: 'from-rose-500 to-pink-500',
  },
  {
    id: 'arxiv',
    name: 'arXiv Research',
    developer: 'Cornell University',
    category: 'Knowledge',
    tagline: 'Search peer-grade preprints in AI, robotics, physics, math, and computer science.',
    examplePrompt: 'arXiv papers on robotics navigation',
    actionPrompts: ['arXiv papers on quantum error correction', 'Research papers about transformers'],
    keyless: true,
    accent: 'from-red-600 to-rose-700',
    featured: true,
  },
  {
    id: 'stackoverflow',
    name: 'Stack Overflow',
    developer: 'Stack Exchange',
    category: 'Developer',
    tagline: 'Search top-voted programming Q&A solutions and debugging fixes live.',
    examplePrompt: 'Stack Overflow react useEffect cleanup',
    actionPrompts: ['Stack Overflow python async timeout', 'Stack Overflow typescript generic constraint'],
    keyless: true,
    accent: 'from-orange-500 to-amber-600',
    featured: true,
  },
  {
    id: 'huggingface',
    name: 'Hugging Face',
    developer: 'Hugging Face Inc.',
    category: 'Live Data',
    tagline: 'Discover trending open-source AI models, downloads, likes, and tasks live.',
    examplePrompt: 'Hugging Face models deepseek',
    actionPrompts: ['Hugging Face models llama', 'Hugging Face models whisper'],
    keyless: true,
    accent: 'from-yellow-400 to-amber-500',
    featured: true,
  },
  {
    id: 'openrouter',
    name: 'OpenRouter Catalog',
    developer: 'OpenRouter',
    category: 'Live Data',
    tagline: 'Explore live multi-provider AI model IDs and context window lengths.',
    examplePrompt: 'OpenRouter models deepseek',
    actionPrompts: ['OpenRouter models claude', 'OpenRouter models list'],
    keyless: true,
    accent: 'from-sky-600 to-indigo-600',
  },
  {
    id: 'gitlab',
    name: 'GitLab Explorer',
    developer: 'GitLab Inc.',
    category: 'Developer',
    tagline: 'Search public GitLab repositories, stars, and open-source project details.',
    examplePrompt: 'GitLab projects nextjs',
    actionPrompts: ['GitLab repos vue', 'GitLab projects kubernetes'],
    keyless: true,
    accent: 'from-orange-600 to-red-600',
  },
  {
    id: 'youtube',
    name: 'YouTube Video Info',
    developer: 'YouTube oEmbed',
    category: 'Productivity',
    tagline: 'Paste any YouTube video URL to fetch its exact title and creator details.',
    examplePrompt: 'Summarize https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    actionPrompts: ['Summarize https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
    keyless: true,
    accent: 'from-red-500 to-red-700',
  },
];

export const DEFAULT_PLUGIN_STATE: PluginState = {
  enabledBuiltIns: [
    'weather',
    'github',
    'gitlab',
    'stackoverflow',
    'arxiv',
    'huggingface',
    'openrouter',
    'youtube',
    'wikipedia',
    'packages',
    'currency',
    'worldtime',
    'dictionary',
    'hackernews',
    'books',
    'countries',
    'holidays',
    'url-reader',
    'calculator',
  ],
  customPlugins: [],
};

export const PLUGINS_STORAGE_KEY = 'aetheris_plugins_v3';

export function loadPluginState(): PluginState {
  if (typeof window === 'undefined') return DEFAULT_PLUGIN_STATE;
  try {
    const v3Raw = window.localStorage.getItem(PLUGINS_STORAGE_KEY);
    const legacyRaw =
      !v3Raw
        ? window.localStorage.getItem('aetheris_plugins_v2') ||
          window.localStorage.getItem('aetheris_plugins_v1')
        : null;
    const raw = v3Raw || legacyRaw;
    if (!raw) return DEFAULT_PLUGIN_STATE;
    const parsed = JSON.parse(raw) as Partial<PluginState>;
    const validIds = new Set<BuiltInPluginId>(BUILT_IN_PLUGINS.map((p) => p.id));
    let enabledBuiltIns = Array.isArray(parsed.enabledBuiltIns)
      ? parsed.enabledBuiltIns.filter((id): id is BuiltInPluginId => validIds.has(id as BuiltInPluginId))
      : DEFAULT_PLUGIN_STATE.enabledBuiltIns;
    if (!v3Raw && legacyRaw) {
      const newlyAdded: BuiltInPluginId[] = [
        'gitlab',
        'stackoverflow',
        'arxiv',
        'huggingface',
        'openrouter',
        'youtube',
      ];
      enabledBuiltIns = Array.from(new Set([...enabledBuiltIns, ...newlyAdded]));
    }
    const customPlugins = Array.isArray(parsed.customPlugins)
      ? parsed.customPlugins.filter(
          (p): p is CustomWebhookPlugin =>
            Boolean(p && typeof p.id === 'string' && typeof p.name === 'string' && typeof p.endpointUrl === 'string'),
        )
      : [];
    return {
      enabledBuiltIns: enabledBuiltIns.length > 0 || Array.isArray(parsed.enabledBuiltIns)
        ? enabledBuiltIns
        : DEFAULT_PLUGIN_STATE.enabledBuiltIns,
      customPlugins,
    };
  } catch {
    return DEFAULT_PLUGIN_STATE;
  }
}

export function savePluginState(state: PluginState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PLUGINS_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
}
