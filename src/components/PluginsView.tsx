import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Plug,
  Search,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ShieldCheck,
  Sparkles,
  X,
  ExternalLink,
  Star,
  Play,
  ArrowRight,
  Trash2,
  Plus,
  Code2,
  Activity,
  Lock,
  Layers,
  Clock,
  Bookmark,
  Copy,
  Check,
  Info,
  AlertTriangle,
  Globe,
} from 'lucide-react';
import {
  ALL_MARKETPLACE_PLUGINS,
  MARKETPLACE_CATEGORIES,
  TOTAL_API_READY_COUNT,
  TOTAL_LIVE_COUNT,
  TOTAL_PLANNED_COUNT,
  TOTAL_PROVIDER_COUNT,
  type IntegrationStatus,
  type MarketplaceCategoryId,
  type MarketplacePlugin,
} from '../data/marketplaceCatalog';
import {
  BUILT_IN_PLUGINS,
  type BuiltInPluginId,
  type CustomWebhookPlugin,
  type PluginState,
} from '../types/plugins';
import { AetherisLogo } from './AetherisLogo';
import { PluginLogo } from './PluginLogo';
import {
  StudioBridgePanel,
  loadStudioAccounts,
  resolveStudioProvider,
  type SavedStudioAccount,
  type StudioProviderId,
} from './StudioBridgePanel';

interface PluginsViewProps {
  pluginState: PluginState;
  onUpdatePlugins: (next: PluginState) => void;
  onTryPrompt: (prompt: string) => void;
  onNotify: (message: string, type?: 'info' | 'success' | 'error') => void;
}

type TopTab = 'marketplace' | 'installed' | 'sdk';
type CollectionFilter =
  | 'all'
  | 'live'
  | 'featured'
  | 'popular'
  | 'trending'
  | 'free'
  | 'api_ready'
  | 'planned'
  | 'installed';

interface IntegrationLogEntry {
  id: string;
  pluginName: string;
  action: string;
  ok: boolean;
  latencyMs?: number;
  summary: string;
  at: string;
}

const WATCHLIST_KEY = 'aetheris_plugin_watchlist_v1';
const LOGS_KEY = 'aetheris_plugin_logs_v1';

function readJsonArray<T>(key: string): T[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveJson(key: string, val: unknown) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // ignore quota errors
  }
}

const STATUS_META: Record<
  IntegrationStatus,
  { label: string; badgeClass: string; dotClass: string }
> = {
  live: {
    label: 'Live · No Key',
    badgeClass:
      'border-emerald-500/30 bg-emerald-500/12 text-emerald-800 dark:border-emerald-400/30 dark:bg-emerald-500/18 dark:text-emerald-200',
    dotClass: 'bg-emerald-500',
  },
  api_ready: {
    label: 'API-Ready',
    badgeClass:
      'border-sky-500/30 bg-sky-500/12 text-[#0369A1] dark:border-sky-400/30 dark:bg-sky-500/18 dark:text-sky-200',
    dotClass: 'bg-sky-500',
  },
  planned: {
    label: 'Planned',
    badgeClass:
      'border-slate-400/30 bg-slate-500/10 text-slate-600 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-300',
    dotClass: 'bg-slate-400',
  },
};

const COLLECTION_TABS: ReadonlyArray<{ id: CollectionFilter; label: string }> = [
  { id: 'all', label: 'All Apps' },
  { id: 'live', label: 'Live Now' },
  { id: 'featured', label: 'Featured' },
  { id: 'popular', label: 'Popular' },
  { id: 'trending', label: 'Trending' },
  { id: 'free', label: 'Free' },
  { id: 'api_ready', label: 'API-Ready' },
  { id: 'planned', label: 'Planned' },
  { id: 'installed', label: 'Installed' },
];

const SAMPLE_MANIFEST = JSON.stringify(
  {
    name: 'My Automation Hook',
    version: '1.0.0',
    description: 'Send summaries or structured tasks from Aetheris AI to my HTTPS endpoint.',
    endpointUrl: 'https://hooks.zapier.com/hooks/catch/123456/abcdef/',
    method: 'POST',
    triggerKeyword: 'automate',
    authHeaderName: 'X-API-Key',
    permissions: ['Send user prompt payload on trigger', 'Require confirmation before writes'],
  },
  null,
  2,
);

export const PluginsView: React.FC<PluginsViewProps> = ({
  pluginState,
  onUpdatePlugins,
  onTryPrompt,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<TopTab>('marketplace');
  const [searchQuery, setSearchQuery] = useState('');
  const [collection, setCollection] = useState<CollectionFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | MarketplaceCategoryId>('all');

  const [selectedPlugin, setSelectedPlugin] = useState<MarketplacePlugin | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<
    Record<string, { ok: boolean; summary: string; latencyMs?: number }>
  >({});

  // Installation modal config form (for API-ready connectors)
  const [cfgUrl, setCfgUrl] = useState('');
  const [cfgMethod, setCfgMethod] = useState<'GET' | 'POST'>('POST');
  const [cfgKeyword, setCfgKeyword] = useState('');
  const [cfgHeaderName, setCfgHeaderName] = useState('');
  const [cfgHeaderValue, setCfgHeaderValue] = useState('');
  const [cfgError, setCfgError] = useState<string | null>(null);
  const [validatingInstall, setValidatingInstall] = useState(false);

  // Watchlist + Integration Logs
  const [watchlist, setWatchlist] = useState<string[]>(() => readJsonArray<string>(WATCHLIST_KEY));
  const [logs, setLogs] = useState<IntegrationLogEntry[]>(() =>
    readJsonArray<IntegrationLogEntry>(LOGS_KEY),
  );

  // Developer SDK state
  const [manifestText, setManifestText] = useState(SAMPLE_MANIFEST);
  const [manifestKey, setManifestKey] = useState('');
  const [manifestStatus, setManifestStatus] = useState<{
    ok: boolean;
    message: string;
    latencyMs?: number;
  } | null>(null);
  const [manifestBusy, setManifestBusy] = useState(false);
  const [copiedSchema, setCopiedSchema] = useState(false);

  // Connected live accounts for Vercel, Figma, and Canva Connect
  const [studioAccounts, setStudioAccounts] = useState<Record<string, SavedStudioAccount>>(() =>
    loadStudioAccounts(),
  );

  // Smooth Escape key handler for the Details modal
  useEffect(() => {
    if (!selectedPlugin) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedPlugin(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedPlugin]);

  const pushLog = (entry: Omit<IntegrationLogEntry, 'id' | 'at'>) => {
    const next: IntegrationLogEntry[] = [
      {
        ...entry,
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      },
      ...logs,
    ].slice(0, 30);
    setLogs(next);
    saveJson(LOGS_KEY, next);
  };

  const toggleWatchlist = (id: string, name: string) => {
    const exists = watchlist.includes(id);
    const next = exists ? watchlist.filter((x) => x !== id) : [...watchlist, id];
    setWatchlist(next);
    saveJson(WATCHLIST_KEY, next);
    onNotify(exists ? `Removed ${name} from roadmap watchlist.` : `Added ${name} to roadmap watchlist.`, 'info');
  };

  const isPluginInstalled = (mp: MarketplacePlugin): boolean => {
    if (mp.builtInId) return pluginState.enabledBuiltIns.includes(mp.builtInId);
    if (mp.id === 'mp-gemini' || mp.id === 'mp-google-search' || mp.id === 'mp-google-docs' || mp.id === 'mp-firebase') {
      return true;
    }
    const studioId = resolveStudioProvider(mp.id);
    if (studioId && studioAccounts[studioId]) return true;
    return pluginState.customPlugins.some(
      (cp) => cp.enabled && cp.name.toLowerCase() === mp.name.toLowerCase(),
    );
  };

  const openDetails = (mp: MarketplacePlugin) => {
    setSelectedPlugin(mp);
    setCfgError(null);
    const existing = pluginState.customPlugins.find(
      (cp) => cp.name.toLowerCase() === mp.name.toLowerCase(),
    );
    setCfgUrl(existing?.endpointUrl || '');
    setCfgMethod(existing?.method || (mp.authMethod === 'webhook' ? 'POST' : 'GET'));
    setCfgKeyword(existing?.triggerKeyword || mp.triggerKeyword || '');
    setCfgHeaderName(
      existing?.authHeaderName || (mp.authMethod === 'api_key' ? 'Authorization' : ''),
    );
    setCfgHeaderValue(existing?.authHeaderValue || '');
  };

  const toggleBuiltIn = (id: BuiltInPluginId) => {
    const exists = pluginState.enabledBuiltIns.includes(id);
    const nextBuiltIns = exists
      ? pluginState.enabledBuiltIns.filter((x) => x !== id)
      : [...pluginState.enabledBuiltIns, id];
    onUpdatePlugins({ ...pluginState, enabledBuiltIns: nextBuiltIns });
    const meta = BUILT_IN_PLUGINS.find((p) => p.id === id);
    onNotify(`${meta?.name || id} ${exists ? 'paused' : 'enabled'}.`, 'info');
  };

  const setAllBuiltIns = (enableAll: boolean) => {
    onUpdatePlugins({
      ...pluginState,
      enabledBuiltIns: enableAll ? BUILT_IN_PLUGINS.map((p) => p.id) : [],
    });
    onNotify(
      enableAll ? `All ${BUILT_IN_PLUGINS.length} live apps enabled.` : 'All built-in apps paused.',
      'info',
    );
  };

  const toggleCustom = (id: string) => {
    const nextCustom = pluginState.customPlugins.map((p) =>
      p.id === id ? { ...p, enabled: !p.enabled } : p,
    );
    onUpdatePlugins({ ...pluginState, customPlugins: nextCustom });
  };

  const deleteCustom = (id: string) => {
    const target = pluginState.customPlugins.find((p) => p.id === id);
    onUpdatePlugins({
      ...pluginState,
      customPlugins: pluginState.customPlugins.filter((p) => p.id !== id),
    });
    onNotify(`Uninstalled ${target?.name || 'plugin'}.`, 'info');
  };

  const runLiveTest = async (params: {
    id: string;
    name: string;
    type: 'builtin' | 'custom';
    query: string;
    customPlugin?: CustomWebhookPlugin;
  }) => {
    setTestingId(params.id);
    try {
      const res = await fetch('/api/plugins/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          params.type === 'builtin'
            ? { type: 'builtin', pluginId: params.id, query: params.query }
            : { type: 'custom', customPlugin: params.customPlugin, query: params.query },
        ),
      });
      const json = await res.json();
      const ok = res.ok && Boolean(json.ok);
      const summary = String(json.summary || json.error || (ok ? 'Verified live connection.' : 'Connection failed.'));
      const latencyMs = typeof json.latencyMs === 'number' ? json.latencyMs : undefined;
      setTestResults((prev) => ({
        ...prev,
        [params.id]: { ok, summary, latencyMs },
      }));
      pushLog({ pluginName: params.name, action: 'Live Test', ok, latencyMs, summary });
      return { ok, summary, latencyMs };
    } catch {
      const summary = 'Network error while testing endpoint.';
      setTestResults((prev) => ({ ...prev, [params.id]: { ok: false, summary } }));
      pushLog({ pluginName: params.name, action: 'Live Test', ok: false, summary });
      return { ok: false, summary };
    } finally {
      setTestingId(null);
    }
  };

  // Genuine validated installation flow: NEVER marks api_ready as installed unless backend test passes!
  const handleValidateAndInstall = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPlugin) return;
    setCfgError(null);
    const cleanUrl = cfgUrl.trim();
    try {
      const parsed = new URL(cleanUrl);
      if (parsed.protocol !== 'https:') {
        setCfgError('Only secure https:// endpoints are allowed.');
        return;
      }
    } catch {
      setCfgError('Enter a valid public https:// API or webhook URL.');
      return;
    }

    const candidate: CustomWebhookPlugin = {
      id: `custom_${selectedPlugin.id.replace(/[^a-z0-9]/gi, '_')}_${Date.now().toString(36)}`,
      name: selectedPlugin.name.slice(0, 50),
      description: selectedPlugin.description.slice(0, 140),
      endpointUrl: cleanUrl,
      method: cfgMethod,
      triggerKeyword: cfgKeyword.trim().slice(0, 40),
      authHeaderName: cfgHeaderName.trim().slice(0, 64),
      authHeaderValue: cfgHeaderValue.trim().slice(0, 500),
      enabled: true,
      createdAt: new Date().toISOString(),
    };

    setValidatingInstall(true);
    try {
      const result = await runLiveTest({
        id: selectedPlugin.id,
        name: selectedPlugin.name,
        type: 'custom',
        query: selectedPlugin.triggerKeyword || `Connection check for ${selectedPlugin.name}`,
        customPlugin: candidate,
      });
      if (!result.ok) {
        setCfgError(
          `Connection could not be verified — plugin was NOT marked installed. Details: ${result.summary}`,
        );
        return;
      }
      const existingIdx = pluginState.customPlugins.findIndex(
        (p) => p.name.toLowerCase() === candidate.name.toLowerCase(),
      );
      const nextCustom =
        existingIdx >= 0
          ? pluginState.customPlugins.map((p, idx) => (idx === existingIdx ? { ...candidate, id: p.id } : p))
          : [...pluginState.customPlugins, candidate];
      onUpdatePlugins({ ...pluginState, customPlugins: nextCustom });
      onNotify(`Verified & installed ${selectedPlugin.name}!`, 'success');
      setSelectedPlugin(null);
    } finally {
      setValidatingInstall(false);
    }
  };

  // Developer SDK: validate JSON manifest & run sandbox test before registering
  const handleRegisterManifest = async (testAndSave: boolean) => {
    setManifestStatus(null);
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(manifestText) as Record<string, unknown>;
    } catch {
      setManifestStatus({ ok: false, message: 'Invalid JSON manifest syntax.' });
      return;
    }

    const name = typeof parsed.name === 'string' ? parsed.name.trim() : '';
    const endpointUrl = typeof parsed.endpointUrl === 'string' ? parsed.endpointUrl.trim() : '';
    const method = parsed.method === 'GET' ? 'GET' : 'POST';
    const description =
      typeof parsed.description === 'string' ? parsed.description.trim() : 'Custom SDK plugin.';
    const triggerKeyword =
      typeof parsed.triggerKeyword === 'string' ? parsed.triggerKeyword.trim() : '';
    const authHeaderName =
      typeof parsed.authHeaderName === 'string' ? parsed.authHeaderName.trim() : '';

    if (!name || name.length < 2) {
      setManifestStatus({ ok: false, message: 'Manifest "name" must be at least 2 characters.' });
      return;
    }
    try {
      const u = new URL(endpointUrl);
      if (u.protocol !== 'https:') throw new Error('HTTPS only');
    } catch {
      setManifestStatus({
        ok: false,
        message: 'Manifest "endpointUrl" must be a valid public https:// URL.',
      });
      return;
    }

    const candidate: CustomWebhookPlugin = {
      id: `sdk_${Date.now().toString(36)}`,
      name: name.slice(0, 50),
      description: description.slice(0, 140),
      endpointUrl,
      method,
      triggerKeyword: triggerKeyword.slice(0, 40),
      authHeaderName: authHeaderName.slice(0, 64),
      authHeaderValue: manifestKey.trim().slice(0, 500),
      enabled: true,
      createdAt: new Date().toISOString(),
    };

    if (!testAndSave) {
      setManifestStatus({
        ok: true,
        message: `Manifest valid for "${candidate.name}" (${candidate.method} ${endpointUrl}). Click "Validate & Register" to test live before installing.`,
      });
      return;
    }

    setManifestBusy(true);
    try {
      const res = await runLiveTest({
        id: candidate.id,
        name: candidate.name,
        type: 'custom',
        query: triggerKeyword || 'SDK manifest health check',
        customPlugin: candidate,
      });
      if (!res.ok) {
        setManifestStatus({
          ok: false,
          latencyMs: res.latencyMs,
          message: `Sandbox check failed — plugin not installed. ${res.summary}`,
        });
        return;
      }
      onUpdatePlugins({
        ...pluginState,
        customPlugins: [...pluginState.customPlugins, candidate],
      });
      setManifestStatus({
        ok: true,
        latencyMs: res.latencyMs,
        message: `Verified live (${res.latencyMs ?? 0} ms) & registered "${candidate.name}"!`,
      });
      setManifestKey('');
      onNotify(`Registered SDK plugin "${candidate.name}".`, 'success');
    } finally {
      setManifestBusy(false);
    }
  };

  const filteredMarketplace = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return ALL_MARKETPLACE_PLUGINS.filter((mp) => {
      if (categoryFilter !== 'all' && mp.category !== categoryFilter) return false;
      if (collection === 'live' && mp.status !== 'live') return false;
      if (collection === 'featured' && !mp.featured) return false;
      if (collection === 'popular' && !mp.popular) return false;
      if (collection === 'trending' && !mp.trending) return false;
      if (collection === 'free' && mp.pricing !== 'Free') return false;
      if (collection === 'api_ready' && mp.status !== 'api_ready') return false;
      if (collection === 'planned' && mp.status !== 'planned') return false;
      if (collection === 'installed' && !isPluginInstalled(mp)) return false;
      if (!q) return true;
      return (
        mp.name.toLowerCase().includes(q) ||
        mp.description.toLowerCase().includes(q) ||
        mp.developer.toLowerCase().includes(q) ||
        mp.features.some((f) => f.toLowerCase().includes(q)) ||
        mp.category.toLowerCase().includes(q)
      );
    });
  }, [searchQuery, categoryFilter, collection, pluginState]);

  const spotlightPlugins = useMemo(
    () => ALL_MARKETPLACE_PLUGINS.filter((mp) => mp.spotlight),
    [],
  );

  const categoryCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const p of ALL_MARKETPLACE_PLUGINS) {
      map[p.category] = (map[p.category] || 0) + 1;
    }
    return map;
  }, []);

  const totalInstalled =
    pluginState.enabledBuiltIns.length +
    pluginState.customPlugins.filter((p) => p.enabled).length +
    Object.keys(studioAccounts).length;

  return (
    <div className="h-full overflow-y-auto overscroll-contain bg-[#F3F8FF] px-2.5 py-3 sm:px-5 sm:py-5 md:px-6 dark:bg-[#040914]">
      <div className="mx-auto max-w-7xl space-y-4 pb-10 sm:space-y-5">
        {/* Premium White / Sky-Blue / Deep-Navy Marketplace Hero */}
        <motion.section
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
          className="relative overflow-hidden rounded-2xl border border-[#0B1B3B]/15 bg-gradient-to-br from-[#07152E] via-[#0B224A] to-[#0E3A7E] p-4 text-white shadow-[0_18px_46px_rgba(11,27,59,0.22)] sm:rounded-3xl sm:p-6"
        >
          <div className="pointer-events-none absolute -top-24 -right-24 h-72 w-72 rounded-full bg-sky-400/25 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-24 left-1/3 h-64 w-64 rounded-full bg-blue-500/20 blur-3xl" />

          <div className="relative z-10 flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0 max-w-2xl">
              <div className="flex flex-wrap items-center gap-2">
                <AetherisLogo size={24} className="[&_span:last-child]:text-white [&_span:last-child]:bg-none" />
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/35 bg-emerald-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-200">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  {TOTAL_LIVE_COUNT} Live · No Key
                </span>
                <span className="inline-flex items-center gap-1 rounded-full border border-sky-300/35 bg-sky-400/18 px-2.5 py-0.5 text-[11px] font-semibold text-sky-100">
                  {TOTAL_API_READY_COUNT} API-Ready
                </span>
                <span className="inline-flex items-center gap-1 rounded-full border border-white/20 bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold text-slate-200">
                  {TOTAL_PLANNED_COUNT} Planned
                </span>
              </div>
              <h1 className="mt-2.5 font-display text-xl font-bold tracking-tight text-white sm:text-3xl">
                AI Plugin Marketplace &amp; Ecosystem
              </h1>
              <p className="mt-1.5 text-xs leading-relaxed text-sky-100/90 sm:text-[13.5px]">
                Discover {TOTAL_PROVIDER_COUNT}+ AI, research, developer, creative, document, automation, marketing &amp; data tools.
                Every listing clearly distinguishes <strong>Live</strong>, <strong>API-Ready</strong>, and <strong>Planned</strong> integrations—nothing is shown as connected until verified.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveTab('sdk')}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-white px-4 text-xs font-bold text-[#0B1B3B] shadow-md transition-transform hover:bg-sky-50 active:scale-[0.98]"
              >
                <Code2 className="h-4 w-4 text-[#0284C7]" />
                Developer SDK
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('installed')}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-sky-300/35 bg-sky-500/20 px-4 text-xs font-bold text-white backdrop-blur-md transition-colors hover:bg-sky-500/30"
              >
                <Plug className="h-4 w-4" />
                Installed ({totalInstalled})
              </button>
            </div>
          </div>

          {/* Primary Navigation Tabs */}
          <div className="relative z-10 mt-4 flex flex-wrap gap-1.5 border-t border-white/15 pt-3">
            {(
              [
                ['marketplace', 'Marketplace', Layers],
                ['installed', `Installed (${totalInstalled})`, CheckCircle2],
                ['sdk', 'Developer SDK & Logs', Code2],
              ] as const
            ).map(([id, label, Icon]) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-all ${
                    active
                      ? 'bg-sky-400 text-[#07152E] shadow-sm'
                      : 'bg-white/10 text-sky-100 hover:bg-white/18'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {label}
                </button>
              );
            })}
          </div>
        </motion.section>

        {/* ================= TAB 1: MARKETPLACE ================= */}
        {activeTab === 'marketplace' && (
          <div className="space-y-4">
            {/* Search + Collection Tabs */}
            <div className="space-y-3 rounded-2xl border border-[#0B1B3B]/10 bg-white p-3 shadow-sm sm:p-4 dark:border-white/10 dark:bg-[#0A1428]">
              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="relative flex-1 sm:max-w-md">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#0284C7]" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search plugins (Canva, Lovable, Replit, GitHub, Vercel, Figma...)"
                    aria-label="Search marketplace plugins"
                    className="h-10 w-full rounded-xl border border-[#0B1B3B]/12 bg-[#F4F9FF] pl-9 pr-9 text-xs text-[#0B1B3B] placeholder-[#647899] focus:border-[#0284C7] focus:bg-white focus:outline-none dark:border-white/12 dark:bg-[#060D1C] dark:text-white"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Clear search"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-1 text-[#647899] hover:bg-sky-100 hover:text-[#0B1B3B] dark:hover:bg-white/10 dark:hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                <div className="text-xs font-semibold text-[#4A5D80] dark:text-slate-300">
                  Showing <span className="font-bold text-[#0B1B3B] dark:text-white">{filteredMarketplace.length}</span> of {ALL_MARKETPLACE_PLUGINS.length} integrations
                </div>
              </div>

              {/* Collection Pills */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {COLLECTION_TABS.map((t) => {
                  const active = collection === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setCollection(t.id)}
                      className={`shrink-0 rounded-full px-3 py-1.5 text-[11px] font-semibold transition-all whitespace-nowrap ${
                        active
                          ? 'bg-[#0B1B3B] text-white shadow-sm dark:bg-sky-500 dark:text-[#07152E]'
                          : 'bg-[#EFF6FF] text-[#1E3A5F] hover:bg-sky-100 dark:bg-white/[0.06] dark:text-slate-300 dark:hover:bg-white/[0.12]'
                      }`}
                    >
                      {t.label}
                    </button>
                  );
                })}
              </div>

              {/* 9 Category Navigation Pills */}
              <div className="flex items-center gap-1.5 overflow-x-auto border-t border-[#0B1B3B]/8 pt-2.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden dark:border-white/10">
                <button
                  type="button"
                  onClick={() => setCategoryFilter('all')}
                  className={`shrink-0 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                    categoryFilter === 'all'
                      ? 'border-[#0284C7] bg-sky-500/12 text-[#0369A1] dark:border-sky-400 dark:bg-sky-500/20 dark:text-sky-200'
                      : 'border-transparent bg-transparent text-[#4A5D80] hover:bg-[#EFF6FF] dark:text-slate-400 dark:hover:bg-white/[0.06]'
                  }`}
                >
                  All Categories (9)
                </button>
                {MARKETPLACE_CATEGORIES.map((cat) => {
                  const active = categoryFilter === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setCategoryFilter(cat.id)}
                      className={`shrink-0 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                        active
                          ? 'border-[#0284C7] bg-sky-500/12 text-[#0369A1] dark:border-sky-400 dark:bg-sky-500/20 dark:text-sky-200'
                          : 'border-transparent bg-transparent text-[#4A5D80] hover:bg-[#EFF6FF] dark:text-slate-400 dark:hover:bg-white/[0.06]'
                      }`}
                    >
                      {cat.shortLabel}
                      <span className="ml-1 opacity-60 tabular-nums">{categoryCounts[cat.id] || 0}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Category heading banner when filtered */}
            {categoryFilter !== 'all' && (
              <div className="rounded-xl border border-sky-200 bg-sky-50/80 px-4 py-2.5 dark:border-sky-500/25 dark:bg-sky-950/30">
                {(() => {
                  const cat = MARKETPLACE_CATEGORIES.find((c) => c.id === categoryFilter);
                  return cat ? (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="font-display text-sm font-bold text-[#0B1B3B] dark:text-white">{cat.label}</h2>
                        <p className="text-[11.5px] text-[#33517A] dark:text-sky-200/80">{cat.tagline}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setCategoryFilter('all')}
                        className="text-xs font-semibold text-[#0284C7] hover:underline dark:text-sky-300"
                      >
                        Show all categories
                      </button>
                    </div>
                  ) : null;
                })()}
              </div>
            )}

            {/* Spotlight: Popular Builders & Creative Apps */}
            {collection === 'all' && categoryFilter === 'all' && !searchQuery.trim() && spotlightPlugins.length > 0 && (
              <section className="rounded-2xl border border-sky-200/80 bg-gradient-to-br from-white via-[#F4F9FF] to-[#E9F3FF] p-3.5 shadow-sm sm:p-4 dark:border-sky-500/20 dark:from-[#0A162B] dark:via-[#0B1933] dark:to-[#081224]">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="flex items-center gap-1.5 font-display text-sm font-bold text-[#0B1B3B] sm:text-[15px] dark:text-white">
                      <Sparkles className="h-4 w-4 text-[#0284C7]" />
                      Popular Builders &amp; Creative Apps
                    </h2>
                    <p className="text-[11px] text-[#4A5D80] dark:text-slate-300">
                      Jump straight into GitHub, Canva, Lovable, Replit, Vercel, Bolt.new, v0 &amp; Figma.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCollection('trending')}
                    className="text-[11px] font-semibold text-[#0284C7] hover:underline dark:text-sky-300"
                  >
                    See trending
                  </button>
                </div>
                <div className="flex gap-2.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  {spotlightPlugins.map((sp) => {
                    const studioId = resolveStudioProvider(sp.id);
                    const connected = studioId ? Boolean(studioAccounts[studioId]) : sp.status === 'live';
                    return (
                      <div
                        key={sp.id}
                        onClick={() => openDetails(sp)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            openDetails(sp);
                          }
                        }}
                        className="flex w-[204px] shrink-0 cursor-pointer flex-col justify-between rounded-xl border border-[#0B1B3B]/10 bg-white p-3 transition-all duration-200 hover:-translate-y-0.5 hover:border-sky-400/70 hover:shadow-[0_10px_24px_rgba(2,132,199,0.14)] active:scale-[0.98] dark:border-white/10 dark:bg-[#0B162C]"
                      >
                        <div className="flex items-center gap-2.5">
                          <PluginLogo name={sp.name} website={sp.website} accent={sp.accent} size="sm" />
                          <div className="min-w-0">
                            <div className="truncate font-display text-xs font-bold text-[#0B1B3B] dark:text-white">
                              {sp.name}
                            </div>
                            <div className={`text-[10px] font-semibold ${connected ? 'text-emerald-600 dark:text-emerald-300' : 'text-[#0284C7] dark:text-sky-300'}`}>
                              {sp.status === 'live'
                                ? 'Live · No Key'
                                : connected
                                  ? 'Account Connected'
                                  : studioId
                                    ? 'Studio Bridge Ready'
                                    : 'API / Webhook'}
                            </div>
                          </div>
                        </div>
                        <div className="mt-2.5 flex items-center justify-between gap-1.5 border-t border-[#0B1B3B]/6 pt-2 dark:border-white/10">
                          <span className="truncate text-[10px] font-medium text-[#647899] dark:text-slate-400">
                            {sp.pricing}
                          </span>
                          <span className="inline-flex items-center gap-0.5 text-[10.5px] font-bold text-[#0284C7] dark:text-sky-300">
                            {sp.status === 'live' ? 'Use Live' : connected ? 'Open' : 'Launch'}
                            <ArrowRight className="h-2.5 w-2.5" />
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Plugin Grid */}
            {filteredMarketplace.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#0B1B3B]/15 bg-white p-10 text-center dark:border-white/15 dark:bg-[#0A1428]">
                <p className="text-sm font-semibold text-[#0B1B3B] dark:text-white">No plugins match your current filter.</p>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setCategoryFilter('all');
                    setCollection('all');
                  }}
                  className="mt-3 rounded-lg bg-[#0B1B3B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E3A5F]"
                >
                  Reset Filters
                </button>
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {filteredMarketplace.map((mp) => {
                  const st = STATUS_META[mp.status];
                  const installed = isPluginInstalled(mp);
                  const watched = watchlist.includes(mp.id);
                  const catLabel =
                    MARKETPLACE_CATEGORIES.find((c) => c.id === mp.category)?.shortLabel || mp.category;

                  return (
                    <article
                      key={mp.id}
                      className="plugin-card-gpu group flex flex-col justify-between rounded-2xl border border-[#0B1B3B]/10 bg-white p-4 shadow-[0_4px_16px_rgba(11,27,59,0.04)] transition-all duration-200 hover:-translate-y-0.5 hover:border-sky-400/60 hover:shadow-[0_12px_28px_rgba(2,132,199,0.12)] dark:border-white/10 dark:bg-[#0B162C]"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <PluginLogo name={mp.name} website={mp.website} accent={mp.accent} size="md" />
                            <div className="min-w-0">
                              <h3 className="truncate font-display text-sm font-bold text-[#0B1B3B] group-hover:text-[#0284C7] dark:text-white dark:group-hover:text-sky-300">
                                {mp.name}
                              </h3>
                              <div className="flex items-center gap-1.5 text-[10.5px] text-[#647899] dark:text-slate-400">
                                <span className="truncate">{catLabel}</span>
                                <span>·</span>
                                <span className="inline-flex items-center gap-0.5 font-semibold text-amber-600 dark:text-amber-300">
                                  <Star className="h-2.5 w-2.5 fill-current" />
                                  {mp.rating.toFixed(1)}
                                </span>
                              </div>
                            </div>
                          </div>
                          <span
                            className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-bold ${st.badgeClass}`}
                          >
                            <span className={`h-1.5 w-1.5 rounded-full ${st.dotClass}`} />
                            {mp.status === 'live' ? 'Live' : mp.status === 'api_ready' ? 'API' : 'Soon'}
                          </span>
                        </div>

                        <p className="mt-2.5 line-clamp-2 text-xs leading-relaxed text-[#4A5D80] dark:text-slate-300">
                          {mp.description}
                        </p>

                        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                          <span className="rounded-md bg-[#F0F7FF] px-1.5 py-0.5 text-[10px] font-semibold text-[#0B1B3B] dark:bg-white/[0.06] dark:text-sky-200">
                            {mp.pricing}
                          </span>
                          {mp.consequential && (
                            <span className="inline-flex items-center gap-0.5 rounded-md bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-200">
                              <AlertTriangle className="h-2.5 w-2.5" />
                              Confirm
                            </span>
                          )}
                          <a
                            href={mp.website}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-0.5 text-[10.5px] font-medium text-[#0284C7] hover:underline dark:text-sky-300"
                          >
                            Site
                            <ExternalLink className="h-2.5 w-2.5" />
                          </a>
                        </div>
                      </div>

                      <div className="mt-3.5 flex items-center gap-1.5 border-t border-[#0B1B3B]/8 pt-2.5 dark:border-white/10">
                        <button
                          type="button"
                          onClick={() => openDetails(mp)}
                          className="inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-[#0B1B3B]/12 bg-[#F4F9FF] px-2.5 text-[11px] font-semibold text-[#0B1B3B] hover:bg-sky-100 dark:border-white/12 dark:bg-white/[0.05] dark:text-slate-200 dark:hover:bg-white/[0.1]"
                        >
                          <Info className="h-3 w-3" />
                          Details
                        </button>
                        {mp.status === 'live' ? (
                          <button
                            type="button"
                            onClick={() =>
                              mp.examplePrompt ? onTryPrompt(mp.examplePrompt) : openDetails(mp)
                            }
                            className={`inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-lg px-2.5 text-[11px] font-bold transition-colors ${
                              installed
                                ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                                : 'bg-[#0B1B3B] text-white hover:bg-[#0284C7]'
                            }`}
                          >
                            {installed ? (
                              <>
                                Try Live <ArrowRight className="h-3 w-3" />
                              </>
                            ) : (
                              'Enable'
                            )}
                          </button>
                        ) : resolveStudioProvider(mp.id) ? (
                          <button
                            type="button"
                            onClick={() => openDetails(mp)}
                            className={`inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-lg px-2.5 text-[11px] font-bold transition-colors ${
                              installed
                                ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                                : 'bg-[#0284C7] text-white hover:bg-[#0369A1]'
                            }`}
                          >
                            <Sparkles className="h-3 w-3" />
                            {installed ? 'Connected' : 'Launch'}
                          </button>
                        ) : mp.status === 'api_ready' ? (
                          <button
                            type="button"
                            onClick={() => openDetails(mp)}
                            className={`inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-lg px-2.5 text-[11px] font-bold transition-colors ${
                              installed
                                ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                                : 'bg-[#0284C7] text-white hover:bg-[#0369A1]'
                            }`}
                          >
                            {installed ? 'Configured' : 'Install'}
                          </button>
                        ) : mp.examplePrompt ? (
                          <div className="flex flex-1 items-center gap-1">
                            <button
                              type="button"
                              onClick={() => onTryPrompt(mp.examplePrompt!)}
                              className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-lg bg-[#0B1B3B] px-2.5 text-[11px] font-bold text-white transition-colors hover:bg-[#0284C7]"
                            >
                              <Sparkles className="h-3 w-3" />
                              Draft
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleWatchlist(mp.id, mp.name)}
                              aria-label={watched ? `Remove ${mp.name} from watchlist` : `Track ${mp.name} roadmap`}
                              className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                                watched
                                  ? 'border-sky-500/40 bg-sky-500/12 text-[#0369A1] dark:text-sky-200'
                                  : 'border-[#0B1B3B]/12 bg-white text-[#4A5D80] hover:bg-slate-50 dark:border-white/12 dark:bg-white/[0.04] dark:text-slate-300'
                              }`}
                            >
                              <Bookmark className="h-3 w-3" fill={watched ? 'currentColor' : 'none'} />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => toggleWatchlist(mp.id, mp.name)}
                            className={`inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold transition-colors ${
                              watched
                                ? 'border-sky-500/40 bg-sky-500/12 text-[#0369A1] dark:text-sky-200'
                                : 'border-[#0B1B3B]/12 bg-white text-[#4A5D80] hover:bg-slate-50 dark:border-white/12 dark:bg-white/[0.04] dark:text-slate-300'
                            }`}
                          >
                            <Bookmark className="h-3 w-3" fill={watched ? 'currentColor' : 'none'} />
                            {watched ? 'Saved' : 'Track'}
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ================= TAB 2: INSTALLED & CONNECTED ================= */}
        {activeTab === 'installed' && (
          <div className="space-y-5">
            {/* Built-in Live Keyless Apps */}
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                <div>
                  <h2 className="font-display text-base font-bold text-[#0B1B3B] dark:text-white">
                    Built-In Live Apps ({BUILT_IN_PLUGINS.length})
                  </h2>
                  <p className="text-xs text-[#4A5D80] dark:text-slate-400">
                    Official keyless integrations ready inside every chat—toggle or run a live test below.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setAllBuiltIns(true)}
                    className="rounded-lg border border-[#0B1B3B]/12 bg-white px-3 py-1.5 text-xs font-semibold text-[#0284C7] hover:bg-sky-50 dark:border-white/12 dark:bg-white/[0.06] dark:text-sky-300"
                  >
                    Enable All
                  </button>
                  <button
                    type="button"
                    onClick={() => setAllBuiltIns(false)}
                    className="rounded-lg border border-[#0B1B3B]/12 bg-white px-3 py-1.5 text-xs font-semibold text-[#4A5D80] hover:bg-slate-100 dark:border-white/12 dark:bg-white/[0.06] dark:text-slate-300"
                  >
                    Pause All
                  </button>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {BUILT_IN_PLUGINS.map((bp) => {
                  const enabled = pluginState.enabledBuiltIns.includes(bp.id);
                  const testRes = testResults[bp.id];
                  const isTesting = testingId === bp.id;
                  return (
                    <div
                      key={bp.id}
                      className={`flex flex-col justify-between rounded-2xl border p-4 transition-all ${
                        enabled
                          ? 'border-sky-400/40 bg-white shadow-sm dark:border-sky-400/25 dark:bg-[#0B162C]'
                          : 'border-[#0B1B3B]/10 bg-white/70 opacity-75 dark:border-white/10 dark:bg-[#081022]'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <PluginLogo
                              name={bp.name}
                              website={
                                ALL_MARKETPLACE_PLUGINS.find((m) => m.builtInId === bp.id)?.website
                              }
                              size="sm"
                            />
                            <div className="min-w-0">
                              <h3 className="truncate font-display text-sm font-bold text-[#0B1B3B] dark:text-white">
                                {bp.name}
                              </h3>
                              <p className="text-[10.5px] font-medium text-[#0284C7] dark:text-sky-300">
                                {bp.developer} · {bp.category}
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={enabled}
                            aria-label={`Toggle ${bp.name}`}
                            onClick={() => toggleBuiltIn(bp.id)}
                            className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                              enabled ? 'bg-[#0284C7]' : 'bg-slate-300 dark:bg-slate-700'
                            }`}
                          >
                            <span
                              className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
                                enabled ? 'translate-x-5' : 'translate-x-0'
                              }`}
                            />
                          </button>
                        </div>
                        <p className="mt-2 text-xs leading-relaxed text-[#4A5D80] dark:text-slate-300">
                          {bp.tagline}
                        </p>
                        {testRes && (
                          <div
                            className={`mt-2.5 rounded-xl border px-2.5 py-2 text-[11px] ${
                              testRes.ok
                                ? 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-950/40 dark:text-emerald-200'
                                : 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/40 dark:text-amber-200'
                            }`}
                          >
                            <span className="line-clamp-2">{testRes.summary}</span>
                            {typeof testRes.latencyMs === 'number' && (
                              <span className="mt-0.5 block font-mono text-[10px] opacity-80">
                                {testRes.latencyMs} ms
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                      <div className="mt-3 flex gap-2 border-t border-[#0B1B3B]/8 pt-2.5 dark:border-white/10">
                        <button
                          type="button"
                          disabled={isTesting}
                          onClick={() =>
                            void runLiveTest({
                              id: bp.id,
                              name: bp.name,
                              type: 'builtin',
                              query: bp.examplePrompt,
                            })
                          }
                          className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-lg border border-[#0B1B3B]/12 bg-[#F4F9FF] text-[11px] font-semibold text-[#0B1B3B] hover:bg-sky-100 dark:border-white/12 dark:bg-white/[0.06] dark:text-white"
                        >
                          {isTesting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />}
                          Test Live
                        </button>
                        <button
                          type="button"
                          onClick={() => onTryPrompt(bp.examplePrompt)}
                          className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-lg bg-[#0B1B3B] text-[11px] font-semibold text-white hover:bg-[#0284C7]"
                        >
                          Use <ArrowRight className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Verified Studio Accounts (Vercel, Figma, Canva Connect) */}
            {Object.values(studioAccounts).length > 0 && (
              <section className="space-y-3">
                <h2 className="px-1 font-display text-base font-bold text-[#0B1B3B] dark:text-white">
                  Connected Studio Accounts ({Object.values(studioAccounts).length})
                </h2>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {Object.values(studioAccounts).map((acct) => {
                    const mp = ALL_MARKETPLACE_PLUGINS.find(
                      (m) => resolveStudioProvider(m.id) === acct.provider,
                    );
                    if (!mp) return null;
                    return (
                      <div
                        key={acct.provider}
                        className="flex items-center justify-between gap-3 rounded-2xl border border-emerald-500/30 bg-white p-4 shadow-sm dark:border-emerald-400/25 dark:bg-[#0B162C]"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <PluginLogo name={mp.name} website={mp.website} size="sm" />
                          <div className="min-w-0">
                            <div className="truncate font-display text-sm font-bold text-[#0B1B3B] dark:text-white">
                              {mp.name}
                            </div>
                            <div className="truncate text-[11px] font-semibold text-emerald-600 dark:text-emerald-300">
                              {acct.accountLabel}
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => openDetails(mp)}
                          className="shrink-0 rounded-lg bg-[#0B1B3B] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#0284C7]"
                        >
                          Manage
                        </button>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Verified Custom External Connectors */}
            <section className="space-y-3">
              <h2 className="px-1 font-display text-base font-bold text-[#0B1B3B] dark:text-white">
                Connected External Apps ({pluginState.customPlugins.length})
              </h2>
              {pluginState.customPlugins.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#0B1B3B]/15 bg-white p-8 text-center dark:border-white/15 dark:bg-[#0A1428]">
                  <Plug className="mx-auto h-6 w-6 text-[#0284C7]" />
                  <p className="mt-2 text-xs font-medium text-[#4A5D80] dark:text-slate-300">
                    No external API or webhook plugins verified yet. Open any <strong>API-Ready</strong> app in the Marketplace to validate &amp; install it.
                  </p>
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  {pluginState.customPlugins.map((cp) => {
                    const testRes = testResults[cp.id];
                    const isTesting = testingId === cp.id;
                    return (
                      <div
                        key={cp.id}
                        className="rounded-2xl border border-[#0B1B3B]/12 bg-white p-4 shadow-sm dark:border-white/12 dark:bg-[#0B162C]"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <h3 className="truncate font-display text-sm font-bold text-[#0B1B3B] dark:text-white">
                                {cp.name}
                              </h3>
                              <span className="rounded bg-sky-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#0369A1] dark:bg-sky-500/20 dark:text-sky-200">
                                {cp.method}
                              </span>
                            </div>
                            <p className="mt-0.5 truncate font-mono text-[10.5px] text-[#647899] dark:text-slate-400">
                              {cp.endpointUrl}
                            </p>
                            {cp.triggerKeyword && (
                              <span className="mt-1 inline-block rounded bg-[#EFF6FF] px-2 py-0.5 text-[10px] font-semibold text-[#0B1B3B] dark:bg-white/10 dark:text-sky-200">
                                Trigger: &ldquo;{cp.triggerKeyword}&rdquo;
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={cp.enabled}
                            aria-label={`Toggle ${cp.name}`}
                            onClick={() => toggleCustom(cp.id)}
                            className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                              cp.enabled ? 'bg-[#0284C7]' : 'bg-slate-300 dark:bg-slate-700'
                            }`}
                          >
                            <span
                              className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
                                cp.enabled ? 'translate-x-5' : 'translate-x-0'
                              }`}
                            />
                          </button>
                        </div>
                        {testRes && (
                          <div
                            className={`mt-2.5 rounded-xl border px-2.5 py-2 text-[11px] ${
                              testRes.ok
                                ? 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-950/40 dark:text-emerald-200'
                                : 'border-red-300 bg-red-50 text-red-900 dark:border-red-500/30 dark:bg-red-950/40 dark:text-red-200'
                            }`}
                          >
                            {testRes.summary}
                          </div>
                        )}
                        <div className="mt-3 flex gap-2 border-t border-[#0B1B3B]/8 pt-2.5 dark:border-white/10">
                          <button
                            type="button"
                            disabled={isTesting}
                            onClick={() =>
                              void runLiveTest({
                                id: cp.id,
                                name: cp.name,
                                type: 'custom',
                                query: cp.triggerKeyword || 'Reconnect check',
                                customPlugin: cp,
                              })
                            }
                            className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-lg border border-[#0B1B3B]/12 bg-[#F4F9FF] text-[11px] font-semibold text-[#0B1B3B] hover:bg-sky-100 dark:border-white/12 dark:bg-white/[0.06] dark:text-white"
                          >
                            {isTesting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />}
                            Reconnect / Test
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteCustom(cp.id)}
                            aria-label={`Uninstall ${cp.name}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-red-200 text-red-600 hover:bg-red-50 dark:border-red-900/50 dark:text-red-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        )}

        {/* ================= TAB 3: DEVELOPER SDK & INTEGRATION LOGS ================= */}
        {activeTab === 'sdk' && (
          <div className="grid gap-4 lg:grid-cols-12">
            {/* Manifest Editor & Validator */}
            <div className="space-y-4 lg:col-span-7">
              <div className="rounded-2xl border border-[#0B1B3B]/12 bg-white p-4 shadow-sm sm:p-5 dark:border-white/12 dark:bg-[#0B162C]">
                <div className="flex items-start justify-between gap-2 pb-3 border-b border-[#0B1B3B]/8 dark:border-white/10">
                  <div>
                    <h2 className="font-display text-base font-bold text-[#0B1B3B] dark:text-white">
                      Plugin Manifest Registration &amp; Sandbox
                    </h2>
                    <p className="text-xs text-[#4A5D80] dark:text-slate-400">
                      Define a standardized JSON manifest, attach optional auth secret, and validate live via our server proxy before registering.
                    </p>
                  </div>
                  <ShieldCheck className="h-5 w-5 shrink-0 text-emerald-500" />
                </div>

                <div className="mt-3 flex items-center justify-between">
                  <span className="font-mono text-[11px] font-semibold text-[#0284C7] dark:text-sky-300">
                    aetheris.plugin.json
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(manifestText).catch(() => {});
                      setCopiedSchema(true);
                      setTimeout(() => setCopiedSchema(false), 1600);
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-[#0B1B3B]/12 px-2 py-1 text-[10.5px] font-semibold text-[#0B1B3B] hover:bg-sky-50 dark:border-white/12 dark:text-slate-200"
                  >
                    {copiedSchema ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                    {copiedSchema ? 'Copied' : 'Copy Schema'}
                  </button>
                </div>

                <textarea
                  value={manifestText}
                  onChange={(e) => setManifestText(e.target.value)}
                  rows={11}
                  spellCheck={false}
                  aria-label="Plugin manifest JSON"
                  className="mt-1.5 w-full rounded-xl border border-[#0B1B3B]/15 bg-[#07152E] p-3.5 font-mono text-xs leading-relaxed text-sky-100 focus:border-sky-400 focus:outline-none"
                />

                <label className="mt-3 block space-y-1 text-xs">
                  <span className="flex items-center gap-1.5 font-semibold text-[#0B1B3B] dark:text-slate-200">
                    <Lock className="h-3.5 w-3.5 text-[#0284C7]" />
                    Optional Auth Header Value (kept masked; never shown in public listings)
                  </span>
                  <input
                    type="password"
                    value={manifestKey}
                    onChange={(e) => setManifestKey(e.target.value)}
                    placeholder="Bearer sk-... or webhook secret"
                    className="h-10 w-full rounded-xl border border-[#0B1B3B]/15 bg-[#F4F9FF] px-3 font-mono text-xs text-[#0B1B3B] focus:border-[#0284C7] focus:bg-white focus:outline-none dark:border-white/12 dark:bg-[#060D1C] dark:text-white"
                  />
                </label>

                {manifestStatus && (
                  <div
                    className={`mt-3 rounded-xl border px-3 py-2 text-xs ${
                      manifestStatus.ok
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-950/40 dark:text-emerald-200'
                        : 'border-red-300 bg-red-50 text-red-900 dark:border-red-500/30 dark:bg-red-950/40 dark:text-red-200'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      {manifestStatus.ok ? (
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                      ) : (
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                      )}
                      <span>{manifestStatus.message}</span>
                    </div>
                  </div>
                )}

                <div className="mt-4 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={manifestBusy}
                    onClick={() => void handleRegisterManifest(false)}
                    className="h-10 rounded-xl border border-[#0B1B3B]/15 bg-white px-4 text-xs font-semibold text-[#0B1B3B] hover:bg-sky-50 dark:border-white/15 dark:bg-white/[0.06] dark:text-white"
                  >
                    Validate JSON
                  </button>
                  <button
                    type="button"
                    disabled={manifestBusy}
                    onClick={() => void handleRegisterManifest(true)}
                    className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#0284C7] px-4 text-xs font-bold text-white shadow-sm hover:bg-[#0369A1] disabled:opacity-60"
                  >
                    {manifestBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                    Validate Live &amp; Register
                  </button>
                </div>
              </div>
            </div>

            {/* Right column: API Docs + Real Integration Logs */}
            <div className="space-y-4 lg:col-span-5">
              <div className="rounded-2xl border border-[#0B1B3B]/12 bg-white p-4 shadow-sm dark:border-white/12 dark:bg-[#0B162C]">
                <h3 className="font-display text-sm font-bold text-[#0B1B3B] dark:text-white">
                  Security &amp; Integration Architecture
                </h3>
                <ul className="mt-2.5 space-y-2 text-xs text-[#4A5D80] dark:text-slate-300">
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                    <span className="leading-relaxed">
                      Only public <strong>HTTPS</strong> endpoints are allowed; localhost and private network addresses are blocked.
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                    <span className="leading-relaxed">
                      Requests are proxied safely through the backend with rate limiting and strict timeouts.
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                    <span className="leading-relaxed">
                      External plugins are <strong>never</strong> marked Installed until a live server validation succeeds.
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                    <span className="leading-relaxed">
                      Payload format for POST webhooks:{' '}
                      <code className="rounded bg-sky-50 px-1 py-0.5 font-mono text-[10.5px] text-[#0284C7] break-all dark:bg-sky-950/60 dark:text-sky-300">
                        {`{ query, source: "aetheris-ai" }`}
                      </code>
                      .
                    </span>
                  </li>
                </ul>
              </div>

              <div className="rounded-2xl border border-[#0B1B3B]/12 bg-white p-4 shadow-sm dark:border-white/12 dark:bg-[#0B162C]">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#0B1B3B]/8 dark:border-white/10">
                  <h3 className="flex items-center gap-1.5 font-display text-sm font-bold text-[#0B1B3B] dark:text-white">
                    <Activity className="h-4 w-4 text-[#0284C7]" />
                    Integration Activity Log
                  </h3>
                  {logs.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setLogs([]);
                        saveJson(LOGS_KEY, []);
                      }}
                      className="text-[11px] font-semibold text-[#647899] hover:text-red-600"
                    >
                      Clear
                    </button>
                  )}
                </div>
                {logs.length === 0 ? (
                  <p className="py-6 text-center text-xs text-[#647899] dark:text-slate-400">
                    Run any <strong>Test Live</strong> or plugin validation to record real connection logs here.
                  </p>
                ) : (
                  <div className="mt-2 max-h-[280px] divide-y divide-[#0B1B3B]/6 overflow-y-auto dark:divide-white/[0.06]">
                    {logs.map((entry) => (
                      <div key={entry.id} className="py-2 text-[11px]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#0B1B3B] dark:text-white">
                            {entry.pluginName}
                          </span>
                          <span className="inline-flex items-center gap-1 font-mono text-[10px] text-[#647899]">
                            <Clock className="h-2.5 w-2.5" />
                            {entry.at}
                            {typeof entry.latencyMs === 'number' && ` · ${entry.latencyMs}ms`}
                          </span>
                        </div>
                        <p className={`mt-0.5 line-clamp-2 ${entry.ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-600 dark:text-red-300'}`}>
                          {entry.ok ? 'OK — ' : 'FAIL — '}
                          {entry.summary}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ================= PLUGIN DETAILS & GENUINE INSTALL MODAL ================= */}
      <AnimatePresence>
        {selectedPlugin && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#07152E]/65 p-3 backdrop-blur-sm sm:p-6"
            onClick={() => setSelectedPlugin(null)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              role="dialog"
              aria-modal="true"
              aria-label={`${selectedPlugin.name} details`}
              onClick={(e) => e.stopPropagation()}
              className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-3xl border border-[#0B1B3B]/15 bg-white shadow-2xl dark:border-white/15 dark:bg-[#0A1428]"
            >
              {/* Modal header */}
              <div className="flex items-start justify-between gap-3 border-b border-[#0B1B3B]/10 bg-gradient-to-r from-[#F0F7FF] to-white p-5 dark:border-white/10 dark:from-[#0D1E3D] dark:to-[#0A1428]">
                <div className="flex items-center gap-3 min-w-0">
                  <PluginLogo
                    name={selectedPlugin.name}
                    website={selectedPlugin.website}
                    accent={selectedPlugin.accent}
                    size="lg"
                  />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-display text-lg font-bold text-[#0B1B3B] dark:text-white">
                        {selectedPlugin.name}
                      </h2>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${STATUS_META[selectedPlugin.status].badgeClass}`}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${STATUS_META[selectedPlugin.status].dotClass}`} />
                        {STATUS_META[selectedPlugin.status].label}
                      </span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[#4A5D80] dark:text-slate-300">
                      <span>by {selectedPlugin.developer}</span>
                      <span>·</span>
                      <span>{selectedPlugin.pricing}</span>
                      <a
                        href={selectedPlugin.website}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-semibold text-[#0284C7] hover:underline dark:text-sky-300"
                      >
                        <Globe className="h-3 w-3" />
                        Official Site
                      </a>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedPlugin(null)}
                  aria-label="Close modal"
                  className="rounded-xl p-1.5 text-[#647899] hover:bg-sky-100 hover:text-[#0B1B3B] dark:text-slate-300 dark:hover:bg-white/10"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="space-y-4 p-5">
                <p className="text-xs leading-relaxed text-[#33517A] sm:text-[13px] dark:text-slate-200">
                  {selectedPlugin.description}
                </p>

                {/* Features & Permissions */}
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-2xl border border-[#0B1B3B]/8 bg-[#F6FAFF] p-3.5 dark:border-white/10 dark:bg-white/[0.03]">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[#0B1B3B] dark:text-sky-200">
                      Capabilities
                    </div>
                    <ul className="mt-2 space-y-1.5 text-xs text-[#33517A] dark:text-slate-300">
                      {selectedPlugin.features.map((f) => (
                        <li key={f} className="flex items-start gap-1.5">
                          <Sparkles className="mt-0.5 h-3 w-3 shrink-0 text-[#0284C7]" />
                          {f}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div className="rounded-2xl border border-[#0B1B3B]/8 bg-[#F6FAFF] p-3.5 dark:border-white/10 dark:bg-white/[0.03]">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[#0B1B3B] dark:text-sky-200">
                      Permissions &amp; Auth
                    </div>
                    <ul className="mt-2 space-y-1.5 text-xs text-[#33517A] dark:text-slate-300">
                      {selectedPlugin.permissions.map((perm) => (
                        <li key={perm} className="flex items-start gap-1.5">
                          <ShieldCheck className="mt-0.5 h-3 w-3 shrink-0 text-emerald-500" />
                          {perm}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                {/* Consequential Action Safety Notice */}
                {selectedPlugin.consequential && (
                  <div className="flex items-start gap-2 rounded-xl border border-amber-300/70 bg-amber-50 px-3 py-2.5 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/35 dark:text-amber-200">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>
                      Aetheris asks for your confirmation before external services perform consequential actions (sending messages, publishing, deleting, or payments).
                    </span>
                  </div>
                )}

                {/* LIVE PLUGIN ACTIONS */}
                {selectedPlugin.status === 'live' && (
                  <div className="space-y-3 rounded-2xl border border-emerald-500/25 bg-emerald-50/70 p-4 dark:border-emerald-400/25 dark:bg-emerald-950/25">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-800 dark:text-emerald-200">
                        <CheckCircle2 className="h-4 w-4" />
                        Ready right now — no API key required
                      </span>
                      {selectedPlugin.builtInId && (
                        <button
                          type="button"
                          onClick={() => toggleBuiltIn(selectedPlugin.builtInId!)}
                          className="rounded-lg border border-emerald-600/30 bg-white px-3 py-1 text-xs font-bold text-emerald-800 hover:bg-emerald-100 dark:bg-emerald-900/40 dark:text-emerald-200"
                        >
                          {isPluginInstalled(selectedPlugin) ? 'Disable Plugin' : 'Enable Plugin'}
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {selectedPlugin.builtInId && (
                        <button
                          type="button"
                          disabled={testingId === selectedPlugin.builtInId}
                          onClick={() =>
                            void runLiveTest({
                              id: selectedPlugin.builtInId!,
                              name: selectedPlugin.name,
                              type: 'builtin',
                              query: selectedPlugin.examplePrompt || '',
                            })
                          }
                          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-emerald-600/30 bg-white px-4 text-xs font-bold text-emerald-800 hover:bg-emerald-100 dark:bg-[#0B162C] dark:text-emerald-200"
                        >
                          {testingId === selectedPlugin.builtInId ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Play className="h-3.5 w-3.5" />
                          )}
                          Test Live Connection
                        </button>
                      )}
                      {selectedPlugin.examplePrompt && (
                        <button
                          type="button"
                          onClick={() => {
                            const p = selectedPlugin.examplePrompt!;
                            setSelectedPlugin(null);
                            onTryPrompt(p);
                          }}
                          className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-xs font-bold text-white hover:bg-emerald-700"
                        >
                          Use in Chat
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                    {selectedPlugin.builtInId && testResults[selectedPlugin.builtInId] && (
                      <div className="rounded-xl bg-white/90 p-2.5 text-[11px] text-[#0B1B3B] dark:bg-[#07152E] dark:text-slate-200">
                        {testResults[selectedPlugin.builtInId].summary}
                        {typeof testResults[selectedPlugin.builtInId].latencyMs === 'number' && (
                          <span className="ml-2 font-mono text-[10px] text-emerald-600">
                            ({testResults[selectedPlugin.builtInId].latencyMs} ms)
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* FLAGSHIP STUDIO BRIDGE & LIVE ACCOUNT CONNECTOR (Vercel, Figma, Canva, Lovable, Replit, Bolt.new, v0) */}
                {(() => {
                  const studioProvider = resolveStudioProvider(selectedPlugin.id);
                  if (!studioProvider) return null;
                  return (
                    <StudioBridgePanel
                      provider={studioProvider}
                      website={selectedPlugin.website}
                      onAccountChange={(prov: StudioProviderId, account: SavedStudioAccount | null) => {
                        setStudioAccounts((prev) => {
                          const next = { ...prev };
                          if (account) next[prov] = account;
                          else delete next[prov];
                          return next;
                        });
                      }}
                      onSendToChat={(p: string) => {
                        setSelectedPlugin(null);
                        onTryPrompt(p);
                      }}
                      onLog={pushLog}
                      onNotify={onNotify}
                    />
                  );
                })()}

                {/* API-READY GENUINE VALIDATION & INSTALL FORM */}
                {selectedPlugin.status === 'api_ready' && (
                  <form
                    onSubmit={(e) => void handleValidateAndInstall(e)}
                    className="space-y-3 rounded-2xl border border-sky-500/25 bg-[#F4F9FF] p-4 dark:border-sky-400/25 dark:bg-[#07152E]"
                  >
                    <div className="text-xs font-bold text-[#0B1B3B] dark:text-white">
                      Configure &amp; Validate Connection
                    </div>
                    <p className="text-[11px] text-[#4A5D80] dark:text-slate-300">
                      This plugin is <strong>not connected yet</strong>. Enter its official HTTPS API or webhook endpoint below. We test the connection server-side before activating.
                    </p>

                    <div className="flex gap-2">
                      <select
                        value={cfgMethod}
                        onChange={(e) => setCfgMethod(e.target.value as 'GET' | 'POST')}
                        className="h-10 rounded-xl border border-[#0B1B3B]/15 bg-white px-2.5 text-xs font-bold text-[#0B1B3B] dark:border-white/15 dark:bg-[#0A1428] dark:text-white"
                      >
                        <option value="POST">POST</option>
                        <option value="GET">GET</option>
                      </select>
                      <input
                        required
                        type="url"
                        value={cfgUrl}
                        onChange={(e) => setCfgUrl(e.target.value)}
                        placeholder={
                          selectedPlugin.defaultWebhookPlaceholder ||
                          'https://api.provider.com/v1/endpoint'
                        }
                        className="h-10 flex-1 rounded-xl border border-[#0B1B3B]/15 bg-white px-3 font-mono text-xs text-[#0B1B3B] focus:border-[#0284C7] focus:outline-none dark:border-white/15 dark:bg-[#0A1428] dark:text-white"
                      />
                    </div>

                    <div className="grid gap-2.5 sm:grid-cols-2">
                      <input
                        value={cfgHeaderName}
                        onChange={(e) => setCfgHeaderName(e.target.value)}
                        placeholder="Auth Header (e.g. Authorization)"
                        className="h-9 rounded-xl border border-[#0B1B3B]/15 bg-white px-3 font-mono text-xs text-[#0B1B3B] focus:border-[#0284C7] focus:outline-none dark:border-white/15 dark:bg-[#0A1428] dark:text-white"
                      />
                      <input
                        type="password"
                        value={cfgHeaderValue}
                        onChange={(e) => setCfgHeaderValue(e.target.value)}
                        placeholder="Bearer token / API key"
                        className="h-9 rounded-xl border border-[#0B1B3B]/15 bg-white px-3 font-mono text-xs text-[#0B1B3B] focus:border-[#0284C7] focus:outline-none dark:border-white/15 dark:bg-[#0A1428] dark:text-white"
                      />
                    </div>

                    <input
                      value={cfgKeyword}
                      onChange={(e) => setCfgKeyword(e.target.value)}
                      placeholder={`Trigger keyword (default: ${selectedPlugin.triggerKeyword || 'all chats'})`}
                      className="h-9 w-full rounded-xl border border-[#0B1B3B]/15 bg-white px-3 text-xs text-[#0B1B3B] focus:border-[#0284C7] focus:outline-none dark:border-white/15 dark:bg-[#0A1428] dark:text-white"
                    />

                    {cfgError && (
                      <div className="rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
                        {cfgError}
                      </div>
                    )}

                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedPlugin(null)}
                        className="h-9 rounded-xl border border-[#0B1B3B]/15 px-4 text-xs font-semibold text-[#4A5D80] dark:border-white/15 dark:text-slate-300"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={validatingInstall}
                        className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#0284C7] px-4 text-xs font-bold text-white hover:bg-[#0369A1] disabled:opacity-60"
                      >
                        {validatingInstall ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <ShieldCheck className="h-3.5 w-3.5" />
                        )}
                        Validate &amp; Install
                      </button>
                    </div>
                  </form>
                )}

                {/* PLANNED HONEST ROADMAP NOTICE (shown for roadmap providers without a Studio Bridge) */}
                {selectedPlugin.status === 'planned' && !resolveStudioProvider(selectedPlugin.id) && (
                  <div className="space-y-3 rounded-2xl border border-slate-300/70 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-900/60">
                    <div className="text-xs font-bold text-[#0B1B3B] dark:text-white">
                      Roadmap Integration — Not Operational Yet
                    </div>
                    <p className="text-xs text-[#4A5D80] dark:text-slate-300">
                      This provider is cataloged honestly as <strong>Planned</strong> because it requires an authorized partner OAuth integration before it can act inside chat. We never show a fake Connected status.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {selectedPlugin.examplePrompt && (
                        <button
                          type="button"
                          onClick={() => {
                            const p = selectedPlugin.examplePrompt!;
                            setSelectedPlugin(null);
                            onTryPrompt(p);
                          }}
                          className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#0284C7] px-4 text-xs font-bold text-white hover:bg-[#0369A1]"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          Draft in Chat
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => toggleWatchlist(selectedPlugin.id, selectedPlugin.name)}
                        className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#0B1B3B] px-4 text-xs font-bold text-white hover:bg-[#0284C7]"
                      >
                        <Bookmark
                          className="h-3.5 w-3.5"
                          fill={watchlist.includes(selectedPlugin.id) ? 'currentColor' : 'none'}
                        />
                        {watchlist.includes(selectedPlugin.id) ? 'Saved on Watchlist' : 'Save to Watchlist'}
                      </button>
                      <a
                        href={selectedPlugin.website}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#0B1B3B]/15 bg-white px-4 text-xs font-semibold text-[#0B1B3B] hover:bg-sky-50 dark:border-white/15 dark:bg-white/[0.06] dark:text-white"
                      >
                        {selectedPlugin.handoffLabel || 'Visit Provider'} <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    </div>
                  </div>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
