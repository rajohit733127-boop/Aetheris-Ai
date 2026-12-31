import React, { useEffect, useState } from 'react';
import { Sun, Moon, Trash2, Save, LogOut, Smartphone } from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton';
import { AetherisLogo } from './AetherisLogo';
import {
  CHAT_MODEL_IDS,
  type AppUser,
  type ChatMode,
  type ModelConfigItem,
  type UserSettingsData,
} from '../types/app';

interface SettingsViewProps {
  user: AppUser | null;
  isAuthenticated: boolean;
  settings: UserSettingsData;
  models: ModelConfigItem[];
  onSaveSettings: (next: UserSettingsData) => Promise<void>;
  onUpdateDisplayName: (name: string) => Promise<void>;
  onClearAllHistory: () => void;
  onOpenAuth: () => void;
  onLogout: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  user,
  isAuthenticated,
  settings,
  models,
  onSaveSettings,
  onUpdateDisplayName,
  onClearAllHistory,
  onOpenAuth,
  onLogout,
}) => {
  const [draft, setDraft] = useState<UserSettingsData>(settings);
  const [displayName, setDisplayName] = useState(user?.displayName || '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  useEffect(() => {
    setDisplayName(user?.displayName || '');
  }, [user?.displayName]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSaveSettings(draft);
      if (isAuthenticated && displayName.trim() && displayName !== user?.displayName) {
        await onUpdateDisplayName(displayName.trim());
      }
    } finally {
      setSaving(false);
    }
  };

  const toggleTheme = async (theme: 'light' | 'dark') => {
    const next = { ...draft, theme };
    setDraft(next);
    await onSaveSettings(next);
  };

  return (
    <div className="h-full overflow-y-auto px-3 py-4 sm:px-4 sm:py-8 md:px-8">
      <form onSubmit={handleSave} className="mx-auto max-w-3xl space-y-5 sm:space-y-6">
        <div className="relative overflow-hidden rounded-2xl border border-[#0B1B3B]/10 bg-[#050914] p-5 text-white shadow-lg sm:rounded-3xl sm:p-6 dark:border-white/10">
          <img
            src="/aetheris-banner.jpg"
            alt="Aetheris AI banner"
            className="pointer-events-none absolute inset-0 h-full w-full object-cover object-right opacity-85"
          />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#050914]/92 via-[#050914]/65 to-transparent" />
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-3">
            <div>
              <AetherisLogo size={30} className="mb-2 [&_span:last-child]:text-white [&_span:last-child]:bg-none" />
              <h1 className="font-display text-xl font-bold tracking-tight text-white sm:text-2xl md:text-3xl">
                Settings
              </h1>
              <p className="mt-1 text-xs text-slate-200/90 sm:text-sm">
                Manage appearance, default AI preferences, privacy controls, and your workspace profile.
              </p>
            </div>
            <span className="rounded-full border border-white/15 bg-white/10 px-3 py-1 text-[11px] font-medium text-sky-200 backdrop-blur-md">
              By Rohit Roy · PM Shri JNV
            </span>
          </div>
        </div>

        {/* Appearance */}
        <section className="rounded-2xl border border-[#0B1B3B]/10 bg-white p-6 dark:border-slate-800 dark:bg-[#0E1729]">
          <h2 className="font-display text-base font-semibold text-[#0B1B3B] dark:text-white">
            Appearance
          </h2>
          <p className="mt-1 text-xs text-[#4A5D80] dark:text-slate-400">
            Choose between the light ice-blue studio theme and deep navy dark mode.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void toggleTheme('light')}
              className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-medium transition-colors ${
                draft.theme === 'light'
                  ? 'border-[#1D4ED8] bg-[#EAF1FC] text-[#1D4ED8]'
                  : 'border-[#0B1B3B]/12 bg-white text-[#4A5D80] hover:bg-[#F3F7FD] dark:border-slate-700 dark:bg-[#101C31] dark:text-slate-300'
              }`}
            >
              <Sun className="h-4 w-4" />
              Light Mode
            </button>
            <button
              type="button"
              onClick={() => void toggleTheme('dark')}
              className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-medium transition-colors ${
                draft.theme === 'dark'
                  ? 'border-[#3B82F6] bg-[#162747] text-blue-300'
                  : 'border-[#0B1B3B]/12 bg-white text-[#4A5D80] hover:bg-[#F3F7FD] dark:border-slate-700 dark:bg-[#101C31] dark:text-slate-300'
              }`}
            >
              <Moon className="h-4 w-4" />
              Dark Mode
            </button>
          </div>
        </section>

        {/* General & AI Preferences */}
        <section className="rounded-2xl border border-[#0B1B3B]/10 bg-white p-6 space-y-5 dark:border-slate-800 dark:bg-[#0E1729]">
          <h2 className="font-display text-base font-semibold text-[#0B1B3B] dark:text-white">
            AI Model Preferences
          </h2>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="settings-default-model"
                className="block text-xs font-semibold text-[#4A5D80] dark:text-slate-300"
              >
                Default Model
              </label>
              <select
                id="settings-default-model"
                value={draft.defaultModel}
                onChange={(e) => setDraft({ ...draft, defaultModel: e.target.value })}
                className="mt-1.5 h-10 w-full rounded-xl border border-[#0B1B3B]/12 bg-[#F6F9FD] pl-3 pr-8 text-sm text-[#0B1B3B] focus:border-[#1D4ED8] focus:outline-none dark:border-slate-700 dark:bg-[#101C31] dark:text-white"
              >
                {models
                  .filter((m) => m.enabled && (CHAT_MODEL_IDS as readonly string[]).includes(m.modelId))
                  .map((m) => (
                    <option key={m.modelId} value={m.modelId}>
                      {m.displayName}
                    </option>
                  ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="settings-default-mode"
                className="block text-xs font-semibold text-[#4A5D80] dark:text-slate-300"
              >
                Default Assistant Mode
              </label>
              <select
                id="settings-default-mode"
                value={draft.defaultMode}
                onChange={(e) => setDraft({ ...draft, defaultMode: e.target.value as ChatMode })}
                className="mt-1.5 h-10 w-full rounded-xl border border-[#0B1B3B]/12 bg-[#F6F9FD] pl-3 pr-8 text-sm text-[#0B1B3B] focus:border-[#1D4ED8] focus:outline-none dark:border-slate-700 dark:bg-[#101C31] dark:text-white"
              >
                <option value="chat">General Chat</option>
                <option value="reasoning">Reasoning</option>
                <option value="coding">Coding</option>
                <option value="study">Study</option>
                <option value="search">Web Search</option>
                <option value="maps">Maps</option>
                <option value="image">Image Design</option>
              </select>
            </div>
          </div>

          <div>
            <label
              htmlFor="settings-language"
              className="block text-xs font-semibold text-[#4A5D80] dark:text-slate-300"
            >
              Preferred Response Language
            </label>
            <select
              id="settings-language"
              value={draft.language}
              onChange={(e) => setDraft({ ...draft, language: e.target.value })}
              className="mt-1.5 h-10 w-full max-w-xs rounded-xl border border-[#0B1B3B]/12 bg-[#F6F9FD] pl-3 pr-8 text-sm text-[#0B1B3B] focus:border-[#1D4ED8] focus:outline-none dark:border-slate-700 dark:bg-[#101C31] dark:text-white"
            >
              <option value="en">English</option>
              <option value="hi">Hindi</option>
              <option value="es">Spanish</option>
              <option value="fr">French</option>
              <option value="de">German</option>
              <option value="ja">Japanese</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="settings-system-instruction"
              className="block text-xs font-semibold text-[#4A5D80] dark:text-slate-300"
            >
              Custom System Instruction
            </label>
            <textarea
              id="settings-system-instruction"
              rows={3}
              value={draft.systemInstruction}
              onChange={(e) => setDraft({ ...draft, systemInstruction: e.target.value })}
              placeholder="Tell Aetheris how to tailor tone, depth, or formatting across conversations..."
              className="mt-1.5 w-full rounded-xl border border-[#0B1B3B]/12 bg-[#F6F9FD] px-3.5 py-2.5 text-sm text-[#0B1B3B] placeholder-[#7B8EAD] focus:border-[#1D4ED8] focus:outline-none dark:border-slate-700 dark:bg-[#101C31] dark:text-white"
            />
          </div>
        </section>

        {/* Privacy & History */}
        <section className="rounded-2xl border border-[#0B1B3B]/10 bg-white p-6 space-y-4 dark:border-slate-800 dark:bg-[#0E1729]">
          <h2 className="font-display text-base font-semibold text-[#0B1B3B] dark:text-white">
            Privacy &amp; Chat History
          </h2>

          <label className="flex items-center justify-between gap-4 cursor-pointer">
            <div>
              <div className="text-sm font-medium text-[#0B1B3B] dark:text-white">
                Save conversation history
              </div>
              <div className="text-xs text-[#4A5D80] dark:text-slate-400">
                Persist chats to your workspace account for recall and semantic search.
              </div>
            </div>
            <input
              type="checkbox"
              checked={draft.saveHistory}
              onChange={(e) => setDraft({ ...draft, saveHistory: e.target.checked })}
              className="h-4 w-4 accent-[#1D4ED8]"
            />
          </label>

          <label className="flex items-center justify-between gap-4 cursor-pointer">
            <div>
              <div className="text-sm font-medium text-[#0B1B3B] dark:text-white">
                Streaming responses
              </div>
              <div className="text-xs text-[#4A5D80] dark:text-slate-400">
                Display generated answers token-by-token in real time.
              </div>
            </div>
            <input
              type="checkbox"
              checked={draft.streamingEnabled}
              onChange={(e) => setDraft({ ...draft, streamingEnabled: e.target.checked })}
              className="h-4 w-4 accent-[#1D4ED8]"
            />
          </label>

          {isAuthenticated && (
            <div className="border-t border-[#0B1B3B]/8 pt-4 dark:border-slate-800">
              <button
                type="button"
                onClick={onClearAllHistory}
                className="inline-flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-xs font-semibold text-red-700 transition-colors hover:bg-red-100 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete All Conversations
              </button>
            </div>
          )}
        </section>

        {/* Account */}
        <section className="rounded-2xl border border-[#0B1B3B]/10 bg-white p-6 space-y-4 dark:border-slate-800 dark:bg-[#0E1729]">
          <h2 className="font-display text-base font-semibold text-[#0B1B3B] dark:text-white">
            Account
          </h2>
          {isAuthenticated && user ? (
            <div className="space-y-4">
              <div>
                <label
                  htmlFor="settings-display-name"
                  className="block text-xs font-semibold text-[#4A5D80] dark:text-slate-300"
                >
                  Display Name
                </label>
                <input
                  id="settings-display-name"
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="mt-1.5 h-10 w-full max-w-sm rounded-xl border border-[#0B1B3B]/12 bg-[#F6F9FD] px-3.5 text-sm text-[#0B1B3B] focus:border-[#1D4ED8] focus:outline-none dark:border-slate-700 dark:bg-[#101C31] dark:text-white"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[#4A5D80] dark:text-slate-400">
                <span>
                  Signed in as <strong className="text-[#0B1B3B] dark:text-white">{user.email}</strong>
                  {' · '}Role: {user.role}
                </span>
                <button
                  type="button"
                  onClick={onLogout}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#0B1B3B]/12 px-3.5 py-2 font-medium text-[#0B1B3B] hover:bg-[#EDF3FB] dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sign out
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-[#4A5D80] dark:text-slate-300">
                Sign in with Email or Google to sync preferences, saved chats, and Google Docs/Slides export.
              </p>
              <button
                type="button"
                onClick={onOpenAuth}
                className="rounded-xl bg-[#0B1B3B] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#1D4ED8] dark:bg-[#1D4ED8] dark:hover:bg-blue-600"
              >
                Sign in
              </button>
            </div>
          )}
        </section>

        {/* Install as App (PWA) */}
        <section className="rounded-2xl border border-[#0B1B3B]/10 bg-white p-6 dark:border-slate-800 dark:bg-[#0E1729]">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#2563EB]/10 text-[#1D4ED8] dark:bg-blue-500/18 dark:text-sky-300">
                <Smartphone className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-base font-semibold text-[#0B1B3B] dark:text-white">
                  Install Aetheris App
                </h2>
                <p className="mt-0.5 text-xs leading-relaxed text-[#4A5D80] dark:text-slate-400">
                  Add Aetheris to your home screen or desktop for faster launch and offline app shell support.
                </p>
              </div>
            </div>
            <PWAInstallButton variant="card" />
          </div>
        </section>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
          <div className="text-xs leading-snug">
            <span className="font-semibold text-[#1D4ED8] dark:text-sky-300">Made by Rohit Roy</span>
            <span className="text-[#4A5D80] dark:text-slate-400"> · PM Shri Jawahar Navodaya Vidyalaya, Class VIII</span>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-xl bg-[#1D4ED8] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#1E40AF] disabled:opacity-60"
          >
            <Save className="h-4 w-4" />
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </form>
    </div>
  );
};
