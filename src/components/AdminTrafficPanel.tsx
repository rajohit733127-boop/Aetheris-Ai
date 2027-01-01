import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Ban,
  CheckCircle2,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Unlock,
} from 'lucide-react';
import { authFetch } from '../lib/firebase';

interface TrafficSnapshot {
  globalEnabled: boolean;
  maintenanceMode: boolean;
  maintenanceMessage: string;
  limits: {
    chatRpm: number;
    imageRpm: number;
    pluginRpm: number;
    authRpm: number;
  };
  blockedKeys: string[];
  metrics: {
    uptimeSeconds: number;
    currentRpm: number;
    totalRequests: number;
    ok2xx: number;
    rateLimited429: number;
    blocked403: number;
    errors5xx: number;
    activeBuckets: number;
    categoryCounts: Record<string, number>;
    rpmSeries: Array<{ label: string; count: number }>;
  };
  recentEvents: Array<{
    id: string;
    timestamp: string;
    type: 'blocked' | 'rate_limited' | 'maintenance' | 'config';
    detail: string;
    clientKey?: string;
  }>;
  recentRequests: Array<{
    id: string;
    timestamp: string;
    method: string;
    path: string;
    category: string;
    clientKey: string;
    status: number;
  }>;
}

interface AdminTrafficPanelProps {
  onNotify: (message: string, type?: 'info' | 'success' | 'error') => void;
}

export const AdminTrafficPanel: React.FC<AdminTrafficPanelProps> = ({ onNotify }) => {
  const [snapshot, setSnapshot] = useState<TrafficSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);

  const [globalEnabled, setGlobalEnabled] = useState(true);
  const [maintenanceMode, setMaintenanceMode] = useState(false);
  const [maintenanceMessage, setMaintenanceMessage] = useState('');
  const [chatRpm, setChatRpm] = useState(120);
  const [imageRpm, setImageRpm] = useState(45);
  const [pluginRpm, setPluginRpm] = useState(60);
  const [authRpm, setAuthRpm] = useState(40);
  const [blockInput, setBlockInput] = useState('');

  const applySnapshot = (next: TrafficSnapshot) => {
    setSnapshot(next);
    setGlobalEnabled(next.globalEnabled);
    setMaintenanceMode(next.maintenanceMode);
    setMaintenanceMessage(next.maintenanceMessage);
    setChatRpm(next.limits.chatRpm);
    setImageRpm(next.limits.imageRpm);
    setPluginRpm(next.limits.pluginRpm);
    setAuthRpm(next.limits.authRpm);
  };

  const fetchTraffic = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const res = await authFetch('/api/admin/traffic');
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load server traffic metrics.');
      applySnapshot(json);
    } catch (err) {
      if (!quiet) {
        onNotify(err instanceof Error ? err.message : 'Unable to load traffic data.', 'error');
      }
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void fetchTraffic(false);
  }, [fetchTraffic]);

  useEffect(() => {
    if (!autoRefresh) return;
    const id = window.setInterval(() => {
      void fetchTraffic(true);
    }, 5000);
    return () => window.clearInterval(id);
  }, [autoRefresh, fetchTraffic]);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await authFetch('/api/admin/traffic', {
        method: 'PATCH',
        body: JSON.stringify({
          globalEnabled,
          maintenanceMode,
          maintenanceMessage,
          limits: { chatRpm, imageRpm, pluginRpm, authRpm },
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to save traffic controls.');
      applySnapshot(json);
      onNotify('Server traffic settings updated.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Update failed.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleBlockKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const key = blockInput.trim();
    if (!key) return;
    try {
      const res = await authFetch('/api/admin/traffic/block', {
        method: 'POST',
        body: JSON.stringify({ key }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not block client.');
      applySnapshot(json);
      setBlockInput('');
      onNotify(`Blocked ${key} from API access.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Block failed.', 'error');
    }
  };

  const handleUnblockKey = async (key: string) => {
    try {
      const res = await authFetch(`/api/admin/traffic/block?key=${encodeURIComponent(key)}`, {
        method: 'DELETE',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not unblock client.');
      applySnapshot(json);
      onNotify(`Unblocked ${key}.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unblock failed.', 'error');
    }
  };

  const handleResetBuckets = async () => {
    try {
      const res = await authFetch('/api/admin/traffic/reset-buckets', { method: 'POST' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to reset rate buckets.');
      applySnapshot(json);
      onNotify('Active rate-limit counters cleared.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Reset failed.', 'error');
    }
  };

  if (loading && !snapshot) {
    return (
      <div className="rounded-2xl border border-[#0B1B3B]/10 bg-white p-8 text-center text-sm text-[#4A5D80] dark:border-slate-800 dark:bg-[#0E1729] dark:text-slate-400">
        Loading live server traffic telemetry...
      </div>
    );
  }

  if (!snapshot) return null;

  const rpmMax = Math.max(1, ...snapshot.metrics.rpmSeries.map((p) => p.count));
  const categories = Object.entries(snapshot.metrics.categoryCounts || {});
  const catMax = Math.max(1, ...categories.map(([, v]) => v));

  return (
    <div className="space-y-4">
      {/* Top Status & Live Poll Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#0B1B3B]/10 bg-white px-4 py-3 dark:border-slate-800 dark:bg-[#0E1729]">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
              snapshot.maintenanceMode
                ? 'bg-amber-500/15 text-amber-800 dark:text-amber-200'
                : snapshot.globalEnabled
                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                : 'bg-slate-500/15 text-slate-700 dark:text-slate-300'
            }`}
          >
            {snapshot.maintenanceMode ? (
              <ShieldAlert className="h-3.5 w-3.5" />
            ) : (
              <ShieldCheck className="h-3.5 w-3.5" />
            )}
            {snapshot.maintenanceMode
              ? 'Maintenance Shield Active'
              : snapshot.globalEnabled
              ? 'Traffic Shield Active'
              : 'Rate Shield Paused'}
          </span>
          <span className="text-xs text-[#4A5D80] dark:text-slate-400">
            Uptime: {Math.floor(snapshot.metrics.uptimeSeconds / 60)}m {snapshot.metrics.uptimeSeconds % 60}s ·{' '}
            {snapshot.metrics.activeBuckets} active buckets
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setAutoRefresh((v) => !v)}
            className={`inline-flex h-8 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors ${
              autoRefresh
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-[#0B1B3B]/12 bg-[#F4F8FD] text-[#4A5D80] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
            }`}
          >
            <Activity className={`h-3.5 w-3.5 ${autoRefresh ? 'animate-pulse' : ''}`} />
            {autoRefresh ? 'Live (5s)' : 'Paused'}
          </button>
          <button
            type="button"
            onClick={() => void fetchTraffic(false)}
            className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-[#0B1B3B]/12 bg-white px-3 text-xs font-semibold text-[#0B1B3B] hover:bg-[#EAF1FC] dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:hover:bg-slate-700"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-2xl border border-[#0B1B3B]/10 bg-white p-4 dark:border-slate-800 dark:bg-[#0E1729]">
          <div className="text-xs font-medium text-[#4A5D80] dark:text-slate-400">Live Traffic (RPM)</div>
          <div className="mt-1 font-display text-2xl font-bold text-[#0B1B3B] tabular-nums dark:text-white">
            {snapshot.metrics.currentRpm}
          </div>
          <div className="mt-1 text-xs text-[#647899] dark:text-slate-400">Requests this minute</div>
        </div>
        <div className="rounded-2xl border border-[#0B1B3B]/10 bg-white p-4 dark:border-slate-800 dark:bg-[#0E1729]">
          <div className="text-xs font-medium text-[#4A5D80] dark:text-slate-400">Total API Hits</div>
          <div className="mt-1 font-display text-2xl font-bold text-[#0B1B3B] tabular-nums dark:text-white">
            {snapshot.metrics.totalRequests}
          </div>
          <div className="mt-1 text-xs text-emerald-700 dark:text-emerald-300">
            {snapshot.metrics.ok2xx} healthy · {snapshot.metrics.errors5xx} 5xx
          </div>
        </div>
        <div className="rounded-2xl border border-[#0B1B3B]/10 bg-white p-4 dark:border-slate-800 dark:bg-[#0E1729]">
          <div className="text-xs font-medium text-[#4A5D80] dark:text-slate-400">Rate Limited (429)</div>
          <div className="mt-1 font-display text-2xl font-bold text-[#0B1B3B] tabular-nums dark:text-white">
            {snapshot.metrics.rateLimited429}
          </div>
          <div className="mt-1 text-xs text-[#647899] dark:text-slate-400">
            {snapshot.metrics.activeBuckets} active buckets
          </div>
        </div>
        <div className="rounded-2xl border border-[#0B1B3B]/10 bg-white p-4 dark:border-slate-800 dark:bg-[#0E1729]">
          <div className="text-xs font-medium text-[#4A5D80] dark:text-slate-400">Blocked (403)</div>
          <div className="mt-1 font-display text-2xl font-bold text-[#0B1B3B] tabular-nums dark:text-white">
            {snapshot.metrics.blocked403}
          </div>
          <div className="mt-1 text-xs text-[#647899] dark:text-slate-400">
            {snapshot.blockedKeys.length} active block rule{snapshot.blockedKeys.length === 1 ? '' : 's'}
          </div>
        </div>
      </div>

      {/* 10-Min RPM Sparkline + Category Breakdown */}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-2xl border border-[#0B1B3B]/10 bg-white p-4 dark:border-slate-800 dark:bg-[#0E1729]">
          <h2 className="font-display text-sm font-bold text-[#0B1B3B] dark:text-white">
            Requests Per Minute (Last 10m UTC)
          </h2>
          <div className="mt-4 flex h-28 items-end gap-1.5">
            {snapshot.metrics.rpmSeries.map((pt) => {
              const pct = Math.max(6, Math.round((pt.count / rpmMax) * 100));
              return (
                <div key={pt.label} className="flex flex-1 flex-col items-center gap-1">
                  <span className="text-[10px] font-semibold text-[#4A5D80] tabular-nums dark:text-slate-400">
                    {pt.count}
                  </span>
                  <div className="flex h-20 w-full items-end rounded-md bg-[#F2F6FC] p-0.5 dark:bg-slate-800">
                    <div
                      className="w-full rounded bg-gradient-to-t from-[#2563EB] to-[#38BDF8] transition-all"
                      style={{ height: `${pct}%` }}
                    />
                  </div>
                  <span className="text-[9.5px] text-[#647899] tabular-nums dark:text-slate-500">
                    {pt.label}
                  </span>
                </div>
              );
            })}
          </div>
        </section>

        <section className="rounded-2xl border border-[#0B1B3B]/10 bg-white p-4 dark:border-slate-800 dark:bg-[#0E1729]">
          <h2 className="font-display text-sm font-bold text-[#0B1B3B] dark:text-white">
            Traffic by Endpoint Category
          </h2>
          <div className="mt-3 space-y-2.5">
            {categories.map(([cat, count]) => (
              <div key={cat}>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold capitalize text-[#0B1B3B] dark:text-slate-200">{cat}</span>
                  <span className="text-[#4A5D80] tabular-nums dark:text-slate-400">{count} hits</span>
                </div>
                <div className="mt-1 h-2 overflow-hidden rounded-full bg-[#EDF3FC] dark:bg-slate-800">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#2563EB] to-[#6366F1]"
                    style={{ width: `${Math.min(100, Math.round((count / catMax) * 100))}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Shield Configuration & IP Blocklist */}
      <div className="grid gap-4 lg:grid-cols-2">
        <form
          onSubmit={handleSaveConfig}
          className="space-y-3.5 rounded-2xl border border-[#0B1B3B]/10 bg-white p-4 dark:border-slate-800 dark:bg-[#0E1729]"
        >
          <div className="flex items-center justify-between">
            <h2 className="font-display text-sm font-bold text-[#0B1B3B] dark:text-white">
              Rate Caps &amp; Maintenance Guard
            </h2>
            <button
              type="button"
              onClick={() => void handleResetBuckets()}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#0B1B3B]/12 bg-[#F4F8FD] px-2.5 text-[11px] font-semibold text-[#1D4ED8] hover:bg-[#EAF1FC] dark:border-slate-700 dark:bg-slate-800 dark:text-sky-300"
            >
              <RotateCcw className="h-3 w-3" />
              Reset Buckets
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <label className="block text-xs">
              <span className="font-semibold text-[#4A5D80] dark:text-slate-300">Chat &amp; Voice RPM</span>
              <input
                type="number"
                min={10}
                max={2000}
                value={chatRpm}
                onChange={(e) => setChatRpm(Number(e.target.value))}
                className="mt-1 h-9 w-full rounded-xl border border-[#0B1B3B]/15 bg-[#F8FAFE] px-3 text-xs font-semibold text-[#0B1B3B] focus:border-[#2563EB] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </label>
            <label className="block text-xs">
              <span className="font-semibold text-[#4A5D80] dark:text-slate-300">Image Studio RPM</span>
              <input
                type="number"
                min={5}
                max={500}
                value={imageRpm}
                onChange={(e) => setImageRpm(Number(e.target.value))}
                className="mt-1 h-9 w-full rounded-xl border border-[#0B1B3B]/15 bg-[#F8FAFE] px-3 text-xs font-semibold text-[#0B1B3B] focus:border-[#2563EB] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </label>
            <label className="block text-xs">
              <span className="font-semibold text-[#4A5D80] dark:text-slate-300">Plugins RPM</span>
              <input
                type="number"
                min={10}
                max={1000}
                value={pluginRpm}
                onChange={(e) => setPluginRpm(Number(e.target.value))}
                className="mt-1 h-9 w-full rounded-xl border border-[#0B1B3B]/15 bg-[#F8FAFE] px-3 text-xs font-semibold text-[#0B1B3B] focus:border-[#2563EB] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </label>
            <label className="block text-xs">
              <span className="font-semibold text-[#4A5D80] dark:text-slate-300">Auth Guard RPM</span>
              <input
                type="number"
                min={5}
                max={500}
                value={authRpm}
                onChange={(e) => setAuthRpm(Number(e.target.value))}
                className="mt-1 h-9 w-full rounded-xl border border-[#0B1B3B]/15 bg-[#F8FAFE] px-3 text-xs font-semibold text-[#0B1B3B] focus:border-[#2563EB] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </label>
          </div>

          <div className="space-y-2 rounded-xl border border-[#0B1B3B]/8 bg-[#F8FAFE] p-3 dark:border-slate-800 dark:bg-slate-900/60">
            <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-[#0B1B3B] dark:text-slate-200">
                Enable Per-Minute Rate Limiting
              </span>
              <input
                type="checkbox"
                checked={globalEnabled}
                onChange={(e) => setGlobalEnabled(e.target.checked)}
                className="h-4 w-4 accent-[#2563EB]"
              />
            </label>
            <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-amber-800 dark:text-amber-300">
                Emergency Maintenance Shield (pauses public AI routes with 503)
              </span>
              <input
                type="checkbox"
                checked={maintenanceMode}
                onChange={(e) => setMaintenanceMode(e.target.checked)}
                className="h-4 w-4 accent-amber-500"
              />
            </label>
            {maintenanceMode && (
              <input
                type="text"
                value={maintenanceMessage}
                onChange={(e) => setMaintenanceMessage(e.target.value)}
                placeholder="Maintenance notice displayed to callers"
                className="h-9 w-full rounded-lg border border-amber-300 bg-white px-2.5 text-xs text-[#0B1B3B] focus:outline-none dark:border-amber-500/30 dark:bg-[#0B1325] dark:text-white"
              />
            )}
          </div>

          <button
            type="submit"
            disabled={saving}
            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#2563EB] text-xs font-semibold text-white transition-colors hover:bg-[#1D4ED8] disabled:opacity-60"
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            {saving ? 'Saving Traffic Shield...' : 'Save Traffic Settings'}
          </button>
        </form>

        {/* IP / Client Blocklist */}
        <section className="flex flex-col rounded-2xl border border-[#0B1B3B]/10 bg-white p-4 dark:border-slate-800 dark:bg-[#0E1729]">
          <h2 className="font-display text-sm font-bold text-[#0B1B3B] dark:text-white">
            IP &amp; Client Access Blocklist
          </h2>
          <p className="mt-0.5 text-xs text-[#4A5D80] dark:text-slate-400">
            Block abusive IPs or Firebase/Email UIDs immediately with HTTP 403. Your own admin session is protected.
          </p>
          <form onSubmit={handleBlockKey} className="mt-3 flex gap-2">
            <input
              type="text"
              value={blockInput}
              onChange={(e) => setBlockInput(e.target.value)}
              placeholder="Enter IP address or client UID..."
              className="h-9 flex-1 rounded-xl border border-[#0B1B3B]/15 bg-[#F8FAFE] px-3 text-xs text-[#0B1B3B] focus:border-[#2563EB] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />
            <button
              type="submit"
              disabled={!blockInput.trim()}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-45"
            >
              <Ban className="h-3.5 w-3.5" />
              Block
            </button>
          </form>

          <div className="mt-3 flex-1 space-y-2 overflow-y-auto max-h-[210px]">
            {snapshot.blockedKeys.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#0B1B3B]/12 p-4 text-center text-xs text-[#647899] dark:border-slate-800 dark:text-slate-400">
                No blocked IPs or clients right now.
              </div>
            ) : (
              snapshot.blockedKeys.map((key) => (
                <div
                  key={key}
                  className="flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50/70 px-3 py-2 text-xs dark:border-rose-500/30 dark:bg-rose-950/30"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Lock className="h-3.5 w-3.5 shrink-0 text-rose-600 dark:text-rose-400" />
                    <span className="truncate font-mono font-semibold text-rose-950 dark:text-rose-100">
                      {key}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleUnblockKey(key)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-[11px] font-semibold text-emerald-700 shadow-xs hover:bg-emerald-50 dark:bg-slate-900 dark:text-emerald-300"
                  >
                    <Unlock className="h-3 w-3" />
                    Unblock
                  </button>
                </div>
              ))
            )}
          </div>
        </section>
      </div>

      {/* Shield Events & Recent Requests */}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-2xl border border-[#0B1B3B]/10 bg-white p-4 dark:border-slate-800 dark:bg-[#0E1729]">
          <h2 className="font-display text-sm font-bold text-[#0B1B3B] dark:text-white">
            Recent Security &amp; Shield Events
          </h2>
          <div className="mt-3 max-h-[240px] space-y-2 overflow-y-auto">
            {snapshot.recentEvents.length === 0 ? (
              <p className="text-xs text-[#647899] dark:text-slate-400">
                No throttles, blocks, or maintenance events recorded yet.
              </p>
            ) : (
              snapshot.recentEvents.map((ev) => (
                <div
                  key={ev.id}
                  className="rounded-xl border border-[#0B1B3B]/8 bg-[#F8FAFE] px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900/50"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                        ev.type === 'blocked'
                          ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                          : ev.type === 'rate_limited'
                          ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                          : 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                      }`}
                    >
                      {ev.type.replace('_', ' ')}
                    </span>
                    <span className="text-[10.5px] text-[#647899] tabular-nums">
                      {ev.timestamp.slice(11, 19)} UTC
                    </span>
                  </div>
                  <div className="mt-1 text-[#0B1B3B] dark:text-slate-200">{ev.detail}</div>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="rounded-2xl border border-[#0B1B3B]/10 bg-white p-4 dark:border-slate-800 dark:bg-[#0E1729]">
          <h2 className="font-display text-sm font-bold text-[#0B1B3B] dark:text-white">
            Live Request Feed
          </h2>
          <div className="mt-3 max-h-[240px] space-y-1.5 overflow-y-auto">
            {snapshot.recentRequests.length === 0 ? (
              <p className="text-xs text-[#647899] dark:text-slate-400">No recent API traffic yet.</p>
            ) : (
              snapshot.recentRequests.map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[#0B1B3B]/6 bg-[#F8FAFE] px-2.5 py-1.5 text-[11px] dark:border-slate-800 dark:bg-slate-900/50"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums ${
                        r.status >= 400
                          ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                          : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      }`}
                    >
                      {r.status}
                    </span>
                    <span className="truncate font-mono text-[#0B1B3B] dark:text-slate-200">
                      {r.method} {r.path}
                    </span>
                  </div>
                  <span className="shrink-0 font-mono text-[10px] text-[#647899] dark:text-slate-400">
                    {r.clientKey}
                  </span>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
