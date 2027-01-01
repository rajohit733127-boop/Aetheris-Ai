import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FolderKanban,
  KeyRound,
  Loader2,
  LogOut,
  Rocket,
  Sparkles,
} from 'lucide-react';
import { PluginLogo } from './PluginLogo';

export type StudioProviderId = 'vercel' | 'figma' | 'canva' | 'lovable' | 'bolt' | 'v0' | 'replit';

export interface SavedStudioAccount {
  provider: 'vercel' | 'figma' | 'canva';
  token: string;
  accountLabel: string;
  connectedAt: string;
}

const ACCOUNTS_KEY = 'aetheris_studio_accounts_v1';

export function loadStudioAccounts(): Record<string, SavedStudioAccount> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(ACCOUNTS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, SavedStudioAccount>) : {};
  } catch {
    return {};
  }
}

export function saveStudioAccounts(map: Record<string, SavedStudioAccount>) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

export function resolveStudioProvider(pluginId: string): StudioProviderId | null {
  switch (pluginId) {
    case 'mp-vercel':
      return 'vercel';
    case 'mp-figma':
      return 'figma';
    case 'mp-canva':
      return 'canva';
    case 'mp-lovable':
      return 'lovable';
    case 'mp-bolt':
      return 'bolt';
    case 'mp-v0':
      return 'v0';
    case 'mp-replit':
      return 'replit';
    default:
      return null;
  }
}

const PROVIDER_META: Record<
  StudioProviderId,
  {
    name: string;
    website: string;
    supportsAccountApi: boolean;
    tokenHint?: string;
    tokenUrl?: string;
    ideaPlaceholder: string;
    defaultIdea: string;
    formats?: ReadonlyArray<{ id: string; label: string }>;
  }
> = {
  lovable: {
    name: 'Lovable',
    website: 'https://lovable.dev/',
    supportsAccountApi: false,
    ideaPlaceholder: 'e.g. A modern student study tracker with streaks, flashcards & dark mode',
    defaultIdea: 'A modern student study tracker with login, streaks, flashcards, and dark mode',
  },
  bolt: {
    name: 'Bolt.new',
    website: 'https://bolt.new/',
    supportsAccountApi: false,
    ideaPlaceholder: 'e.g. An interactive habit tracker dashboard with charts and local storage',
    defaultIdea: 'An interactive habit tracker dashboard with charts and local storage',
  },
  v0: {
    name: 'v0 by Vercel',
    website: 'https://v0.dev/',
    supportsAccountApi: false,
    ideaPlaceholder: 'e.g. A crisp white, sky-blue, and navy SaaS pricing page with toggle',
    defaultIdea: 'A crisp white, sky-blue, and deep-navy SaaS pricing page with monthly/yearly toggle',
  },
  replit: {
    name: 'Replit',
    website: 'https://replit.com/',
    supportsAccountApi: false,
    ideaPlaceholder: 'e.g. A colorful interactive science quiz game with score & timer',
    defaultIdea: 'A colorful interactive science quiz web app with animations, score, and timer',
    formats: [
      { id: 'html', label: 'HTML/JS' },
      { id: 'react', label: 'React' },
      { id: 'python3', label: 'Python' },
      { id: 'nodejs', label: 'Node.js' },
    ],
  },
  canva: {
    name: 'Canva',
    website: 'https://www.canva.com/',
    supportsAccountApi: true,
    tokenHint: 'Optional Canva Connect OAuth Bearer token',
    tokenUrl: 'https://www.canva.com/developers/',
    ideaPlaceholder: 'e.g. School Science Fair poster with bold modern typography',
    defaultIdea: 'Vibrant School Science Fair poster with bold headline, icons, and date section',
    formats: [
      { id: 'posters', label: 'Poster' },
      { id: 'presentations', label: 'Slides' },
      { id: 'thumbnails', label: 'Thumbnail' },
      { id: 'instagram', label: 'Instagram' },
      { id: 'logos', label: 'Logo' },
      { id: 'flyers', label: 'Flyer' },
    ],
  },
  vercel: {
    name: 'Vercel',
    website: 'https://vercel.com/',
    supportsAccountApi: true,
    tokenHint: 'Paste Vercel personal token',
    tokenUrl: 'https://vercel.com/account/tokens',
    ideaPlaceholder: 'e.g. Deploy my Vite + React + Express full-stack app cleanly',
    defaultIdea: 'Deploy a Vite React frontend with SPA routing and security headers on Vercel',
  },
  figma: {
    name: 'Figma',
    website: 'https://www.figma.com/',
    supportsAccountApi: true,
    tokenHint: 'Paste Figma personal token',
    tokenUrl: 'https://www.figma.com/developers/api#access-tokens',
    ideaPlaceholder: 'e.g. Mobile banking dashboard wireframe tokens and card components',
    defaultIdea: 'Clean mobile analytics dashboard frame layout with design tokens and color palette',
  },
};

interface StudioBridgePanelProps {
  provider: StudioProviderId;
  website: string;
  onAccountChange: (provider: StudioProviderId, account: SavedStudioAccount | null) => void;
  onSendToChat: (prompt: string) => void;
  onLog: (entry: { pluginName: string; action: string; ok: boolean; latencyMs?: number; summary: string }) => void;
  onNotify: (message: string, type?: 'info' | 'success' | 'error') => void;
}

export const StudioBridgePanel: React.FC<StudioBridgePanelProps> = ({
  provider,
  website,
  onAccountChange,
  onSendToChat,
  onLog,
  onNotify,
}) => {
  const meta = PROVIDER_META[provider];

  // Instant Studio Bridge state (zero API key!)
  const [idea, setIdea] = useState(meta.defaultIdea);
  const [templateType, setTemplateType] = useState(meta.formats?.[0]?.id || '');
  const [launching, setLaunching] = useState(false);
  const [launchResult, setLaunchResult] = useState<{
    prompt: string;
    launchUrl: string;
    launchNote: string;
    aiEnhanced: boolean;
  } | null>(null);
  const [launchError, setLaunchError] = useState<string | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  // Live Account API state (Vercel, Figma, Canva Connect)
  const [savedAccount, setSavedAccount] = useState<SavedStudioAccount | null>(null);
  const [tokenInput, setTokenInput] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionResult, setActionResult] = useState<{
    summary: string;
    items: Array<{ title: string; subtitle: string; url: string }>;
  } | null>(null);
  const [figmaFileUrl, setFigmaFileUrl] = useState('');

  useEffect(() => {
    setIdea(meta.defaultIdea);
    setTemplateType(meta.formats?.[0]?.id || '');
    setLaunchResult(null);
    setLaunchError(null);
    setConnectError(null);
    setActionResult(null);
    setTokenInput('');
    const accounts = loadStudioAccounts();
    setSavedAccount(accounts[provider] || null);
  }, [provider, meta.defaultIdea, meta.formats]);

  const handleGenerateLaunch = async (e: React.FormEvent) => {
    e.preventDefault();
    setLaunchError(null);
    setLaunching(true);
    try {
      const res = await fetch('/api/plugins/studio-launch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, idea: idea.trim(), templateType }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setLaunchError(String(json.error || 'Could not prepare launch link.'));
        return;
      }
      setLaunchResult({
        prompt: String(json.prompt),
        launchUrl: String(json.launchUrl),
        launchNote: String(json.launchNote),
        aiEnhanced: Boolean(json.aiEnhanced),
      });
      onLog({
        pluginName: meta.name,
        action: 'Studio Bridge',
        ok: true,
        latencyMs: typeof json.latencyMs === 'number' ? json.latencyMs : undefined,
        summary: `Prepared ${meta.name} launch brief (${json.aiEnhanced ? 'AI-optimized' : 'template'}).`,
      });
    } catch {
      setLaunchError('Network error while preparing launch brief.');
    } finally {
      setLaunching(false);
    }
  };

  const handleCopyPrompt = (text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedPrompt(true);
    onNotify(`Copied ${meta.name} prompt to clipboard.`, 'success');
    setTimeout(() => setCopiedPrompt(false), 1800);
  };

  const handleConnectAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!meta.supportsAccountApi) return;
    setConnectError(null);
    setConnecting(true);
    try {
      const res = await fetch('/api/plugins/provider/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, token: tokenInput.trim() }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setConnectError(String(json.error || `Could not verify ${meta.name} token.`));
        onLog({
          pluginName: meta.name,
          action: 'Account Verify',
          ok: false,
          latencyMs: typeof json.latencyMs === 'number' ? json.latencyMs : undefined,
          summary: String(json.error || 'Token rejected.'),
        });
        return;
      }
      const nextAccount: SavedStudioAccount = {
        provider: provider as 'vercel' | 'figma' | 'canva',
        token: tokenInput.trim(),
        accountLabel: String(json.accountLabel || meta.name),
        connectedAt: new Date().toISOString(),
      };
      const all = loadStudioAccounts();
      all[provider] = nextAccount;
      saveStudioAccounts(all);
      setSavedAccount(nextAccount);
      setTokenInput('');
      if (Array.isArray(json.projects) && json.projects.length > 0) {
        setActionResult({
          summary: String(json.summary),
          items: json.projects.map((p: { name: string; framework: string | null; url: string }) => ({
            title: p.name,
            subtitle: p.framework || 'Production project',
            url: p.url,
          })),
        });
      }
      onAccountChange(provider, nextAccount);
      onLog({
        pluginName: meta.name,
        action: 'Account Verify',
        ok: true,
        latencyMs: typeof json.latencyMs === 'number' ? json.latencyMs : undefined,
        summary: String(json.summary || `Connected as ${nextAccount.accountLabel}.`),
      });
      onNotify(`Connected to ${meta.name} as ${nextAccount.accountLabel}!`, 'success');
    } catch {
      setConnectError(`Network error while contacting ${meta.name}.`);
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnectAccount = () => {
    const all = loadStudioAccounts();
    delete all[provider];
    saveStudioAccounts(all);
    setSavedAccount(null);
    setActionResult(null);
    onAccountChange(provider, null);
    onNotify(`Disconnected ${meta.name} account.`, 'info');
  };

  const handleRunAccountAction = async (action: 'list_projects' | 'inspect_file' | 'list_designs') => {
    if (!savedAccount) return;
    setConnectError(null);
    setActionBusy(true);
    try {
      const res = await fetch('/api/plugins/provider/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider,
          action,
          token: savedAccount.token,
          fileUrl: action === 'inspect_file' ? figmaFileUrl.trim() : undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setConnectError(String(json.error || 'Action failed.'));
        return;
      }
      setActionResult({
        summary: String(json.summary || 'Success'),
        items: Array.isArray(json.items) ? json.items : [],
      });
      onLog({
        pluginName: meta.name,
        action: action.replace('_', ' '),
        ok: true,
        latencyMs: typeof json.latencyMs === 'number' ? json.latencyMs : undefined,
        summary: String(json.summary || 'Loaded live data.'),
      });
    } catch {
      setConnectError(`Network error during ${meta.name} request.`);
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      {/* 1. LIVE ACCOUNT CONNECTION (Vercel, Figma, Canva Connect) */}
      {meta.supportsAccountApi && (
        <div className="rounded-2xl border border-emerald-500/25 bg-emerald-50/55 p-4 dark:border-emerald-400/20 dark:bg-emerald-950/20">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <PluginLogo name={meta.name} website={website} size="xs" />
              <span className="text-xs font-bold text-[#0B1B3B] dark:text-white">
                {savedAccount ? `Connected: ${savedAccount.accountLabel}` : `Connect Live ${meta.name} Account`}
              </span>
            </div>
            {savedAccount ? (
              <button
                type="button"
                onClick={handleDisconnectAccount}
                className="inline-flex items-center gap-1 rounded-lg border border-red-300/70 bg-white px-2.5 py-1 text-[10.5px] font-semibold text-red-600 hover:bg-red-50 dark:border-red-900/50 dark:bg-[#0B162C] dark:text-red-300"
              >
                <LogOut className="h-3 w-3" />
                Disconnect
              </button>
            ) : (
              meta.tokenUrl && (
                <a
                  href={meta.tokenUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-[#0284C7] hover:underline dark:text-sky-300"
                >
                  Get Token <ExternalLink className="h-2.5 w-2.5" />
                </a>
              )
            )}
          </div>

          {!savedAccount ? (
            <form onSubmit={(e) => void handleConnectAccount(e)} className="mt-2.5 space-y-2">
              <div className="flex flex-col gap-2 sm:flex-row">
                <div className="relative flex-1">
                  <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#0284C7]" />
                  <input
                    required
                    type="password"
                    value={tokenInput}
                    onChange={(e) => setTokenInput(e.target.value)}
                    placeholder={meta.tokenHint}
                    className="h-9 w-full rounded-xl border border-[#0B1B3B]/15 bg-white pl-9 pr-3 font-mono text-xs text-[#0B1B3B] focus:border-[#0284C7] focus:outline-none dark:border-white/15 dark:bg-[#0A1428] dark:text-white"
                  />
                </div>
                <button
                  type="submit"
                  disabled={connecting}
                  className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
                >
                  {connecting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                  Verify &amp; Connect
                </button>
              </div>
              <p className="text-[10.5px] text-[#4A5D80] dark:text-slate-300">
                Checked live against the official {meta.name} API. Your token stays local in your browser and is never stored on our servers.
              </p>
            </form>
          ) : (
            <div className="mt-3 space-y-2.5">
              {provider === 'vercel' && (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void handleRunAccountAction('list_projects')}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#0B1B3B] px-3.5 text-xs font-bold text-white hover:bg-[#0284C7] disabled:opacity-60"
                >
                  {actionBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FolderKanban className="h-3.5 w-3.5" />}
                  Load My Vercel Projects
                </button>
              )}
              {provider === 'canva' && (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void handleRunAccountAction('list_designs')}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#0B1B3B] px-3.5 text-xs font-bold text-white hover:bg-[#0284C7] disabled:opacity-60"
                >
                  {actionBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FolderKanban className="h-3.5 w-3.5" />}
                  Load My Canva Designs
                </button>
              )}
              {provider === 'figma' && (
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    value={figmaFileUrl}
                    onChange={(e) => setFigmaFileUrl(e.target.value)}
                    placeholder="Paste figma.com/design/... URL to inspect pages & frames"
                    className="h-9 flex-1 rounded-xl border border-[#0B1B3B]/15 bg-white px-3 text-xs text-[#0B1B3B] focus:border-[#0284C7] focus:outline-none dark:border-white/15 dark:bg-[#0A1428] dark:text-white"
                  />
                  <button
                    type="button"
                    disabled={actionBusy || !figmaFileUrl.trim()}
                    onClick={() => void handleRunAccountAction('inspect_file')}
                    className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#0B1B3B] px-3.5 text-xs font-bold text-white hover:bg-[#0284C7] disabled:opacity-60"
                  >
                    {actionBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                    Inspect File
                  </button>
                </div>
              )}

              {actionResult && (
                <div className="space-y-1.5 rounded-xl border border-emerald-500/20 bg-white p-3 dark:border-emerald-400/20 dark:bg-[#07152E]">
                  <div className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                    {actionResult.summary}
                  </div>
                  {actionResult.items.length > 0 && (
                    <div className="grid gap-1.5 sm:grid-cols-2">
                      {actionResult.items.map((item, idx) => (
                        <a
                          key={`${item.title}-${idx}`}
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center justify-between gap-2 rounded-lg border border-[#0B1B3B]/8 bg-[#F4F9FF] px-2.5 py-1.5 text-[11px] transition-colors hover:border-sky-400 dark:border-white/10 dark:bg-white/[0.04]"
                        >
                          <div className="min-w-0">
                            <div className="truncate font-semibold text-[#0B1B3B] dark:text-white">
                              {item.title}
                            </div>
                            <div className="truncate text-[10px] text-[#647899] dark:text-slate-400">
                              {item.subtitle}
                            </div>
                          </div>
                          <ExternalLink className="h-3 w-3 shrink-0 text-[#0284C7]" />
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {connectError && (
            <div className="mt-2 rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-[11px] text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
              {connectError}
            </div>
          )}
        </div>
      )}

      {/* 2. INSTANT STUDIO BRIDGE (Zero API key needed — live AI prompt + official launcher) */}
      <form
        onSubmit={(e) => void handleGenerateLaunch(e)}
        className="space-y-3 rounded-2xl border border-sky-400/35 bg-gradient-to-br from-[#F4F9FF] via-white to-[#EDF6FF] p-4 dark:border-sky-400/25 dark:from-[#07152E] dark:via-[#0B1933] dark:to-[#07152E]"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <PluginLogo name={meta.name} website={website} size="xs" />
            <div>
              <div className="text-xs font-bold text-[#0B1B3B] dark:text-white">
                Instant {meta.name} Studio Bridge
              </div>
              <div className="text-[10.5px] text-[#4A5D80] dark:text-slate-300">
                No API key needed — crafts an optimized brief &amp; opens {meta.name} directly.
              </div>
            </div>
          </div>
          <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
            Ready Now
          </span>
        </div>

        {meta.formats && (
          <div className="flex flex-wrap gap-1.5">
            {meta.formats.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setTemplateType(f.id)}
                className={`rounded-lg px-2.5 py-1 text-[10.5px] font-semibold transition-all ${
                  templateType === f.id
                    ? 'bg-[#0B1B3B] text-white shadow-sm dark:bg-sky-500 dark:text-[#07152E]'
                    : 'bg-white text-[#4A5D80] ring-1 ring-[#0B1B3B]/10 hover:bg-sky-50 dark:bg-white/[0.06] dark:text-slate-300 dark:ring-white/10'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        )}

        <textarea
          rows={2}
          required
          value={idea}
          onChange={(e) => setIdea(e.target.value)}
          placeholder={meta.ideaPlaceholder}
          className="w-full resize-none rounded-xl border border-[#0B1B3B]/15 bg-white px-3 py-2 text-xs text-[#0B1B3B] placeholder-[#647899] focus:border-[#0284C7] focus:outline-none dark:border-white/15 dark:bg-[#060D1C] dark:text-white"
        />

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="submit"
            disabled={launching}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#0284C7] px-4 text-xs font-bold text-white shadow-sm transition-all hover:bg-[#0369A1] active:scale-[0.98] disabled:opacity-60"
          >
            {launching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Rocket className="h-3.5 w-3.5" />}
            Generate &amp; Launch {meta.name}
          </button>
          <button
            type="button"
            onClick={() => onSendToChat(idea.trim() || meta.defaultIdea)}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#0B1B3B]/15 bg-white px-3.5 text-xs font-semibold text-[#0B1B3B] hover:bg-sky-50 dark:border-white/15 dark:bg-white/[0.06] dark:text-white"
          >
            Build in Chat <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {launchError && (
          <div className="rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-[11px] text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
            {launchError}
          </div>
        )}

        {launchResult && (
          <div className="space-y-2.5 rounded-xl border border-sky-400/40 bg-white p-3.5 shadow-sm dark:border-sky-400/25 dark:bg-[#060D1C]">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 text-[10.5px] font-bold text-[#0284C7] dark:text-sky-300">
                <Sparkles className="h-3 w-3" />
                {launchResult.aiEnhanced ? 'AI-Optimized Prompt Ready' : 'Launch Brief Ready'}
              </span>
              <button
                type="button"
                onClick={() => handleCopyPrompt(launchResult.prompt)}
                className="inline-flex items-center gap-1 rounded-md border border-[#0B1B3B]/12 px-2 py-0.5 text-[10.5px] font-semibold text-[#0B1B3B] hover:bg-sky-50 dark:border-white/15 dark:text-slate-200"
              >
                {copiedPrompt ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                {copiedPrompt ? 'Copied!' : 'Copy'}
              </button>
            </div>
            <p className="max-h-36 overflow-y-auto whitespace-pre-wrap rounded-lg bg-[#F4F9FF] p-2.5 font-mono text-[11px] leading-relaxed text-[#0B1B3B] dark:bg-white/[0.04] dark:text-sky-100">
              {launchResult.prompt}
            </p>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[10.5px] text-[#4A5D80] dark:text-slate-400">
                {launchResult.launchNote}
              </span>
              <a
                href={launchResult.launchUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => handleCopyPrompt(launchResult.prompt)}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-[#0B1B3B] px-3.5 text-[11px] font-bold text-white transition-colors hover:bg-[#0284C7] dark:bg-sky-500 dark:text-[#07152E] dark:hover:bg-sky-400"
              >
                Open {meta.name}
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>
        )}
      </form>
    </div>
  );
};
