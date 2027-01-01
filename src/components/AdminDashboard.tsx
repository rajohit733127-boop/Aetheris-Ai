import React, { useEffect, useState } from 'react';
import { RefreshCw, AlertCircle, Shield, CreditCard, BarChart3, Activity } from 'lucide-react';
import { authFetch } from '../lib/firebase';
import { AetherisLogo } from './AetherisLogo';
import { AdminUpiPanel } from './AdminUpiPanel';
import { AdminTrafficPanel } from './AdminTrafficPanel';
import type { ModelConfigItem } from '../types/app';
import { formatRelativeDate } from '../utils/chatUtils';

interface AdminOverview {
  stats: {
    totalUsers: number;
    activeUsers: number;
    totalConversations: number;
    totalMessages: number;
    totalPromptTokens: number;
    totalCompletionTokens: number;
    totalRequests: number;
    errorRequests: number;
    recentRequests72h?: number;
    recentErrors72h?: number;
    activeRequests?: number;
    activeErrorRequests?: number;
    archivedErrorRequests?: number;
    plusSubscribers?: number;
    proSubscribers?: number;
    totalRevenueInr?: number;
    pendingPayments?: number;
  };
  modelBreakdown: Array<{
    model: string;
    requests: number;
    errors?: number;
    tokens: number;
    avgLatencyMs: number;
  }>;
  recentErrors: Array<{
    id: number;
    model: string;
    mode: string;
    errorMessage: string | null;
    latencyMs: number;
    createdAt: string;
    isLegacy?: boolean;
  }>;
  users: Array<{
    id: number;
    uid: string;
    email: string;
    displayName: string | null;
    role: string;
    isActive: boolean;
    conversationCount: number;
    lastSeenAt: string;
  }>;
  modelConfigs: ModelConfigItem[];
}

interface AdminDashboardProps {
  onNotify: (message: string, type?: 'info' | 'success' | 'error') => void;
  onModelsUpdated: () => void;
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  onNotify,
  onModelsUpdated,
}) => {
  const [data, setData] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [clearingErrors, setClearingErrors] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'overview' | 'payments' | 'traffic'>('overview');

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch('/api/admin/overview');
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Unable to load admin metrics.');
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Admin access denied.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const toggleModelEnabled = async (model: ModelConfigItem) => {
    try {
      const res = await authFetch(`/api/admin/models/${encodeURIComponent(model.modelId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !model.enabled }),
      });
      if (!res.ok) throw new Error('Failed to update model configuration.');
      onNotify(`${model.displayName} ${!model.enabled ? 'enabled' : 'disabled'}.`, 'success');
      await load();
      onModelsUpdated();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Update failed.', 'error');
    }
  };

  const toggleUserActive = async (userId: number, currentActive: boolean) => {
    try {
      const res = await authFetch(`/api/admin/users/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !currentActive }),
      });
      if (!res.ok) throw new Error('Failed to update user status.');
      onNotify('User status updated.', 'success');
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Update failed.', 'error');
    }
  };

  const clearErrors = async (scope: 'retired' | 'all') => {
    setClearingErrors(true);
    try {
      const res = await authFetch(`/api/admin/errors?scope=${scope}`, { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to clear error logs.');
      onNotify(`Cleared ${json.deletedCount ?? 0} error log${json.deletedCount === 1 ? '' : 's'}.`, 'success');
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to clear errors.', 'error');
    } finally {
      setClearingErrors(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-sm text-[#4A5D80] dark:text-slate-400">
        Loading administrator dashboard...
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <div className="max-w-md rounded-2xl border border-[#0B1B3B]/10 bg-white p-8 text-center dark:border-slate-800 dark:bg-[#0E1729]">
          <Shield className="mx-auto h-8 w-8 text-[#1D4ED8] dark:text-blue-400" />
          <h1 className="mt-4 font-display text-lg font-bold text-[#0B1B3B] dark:text-white">
            Administrator Access Required
          </h1>
          <p className="mt-2 text-sm text-[#4A5D80] dark:text-slate-300">
            {error || 'Only authorized administrators can view platform analytics.'}
          </p>
        </div>
      </div>
    );
  }

  const maxModelRequests = Math.max(1, ...data.modelBreakdown.map((m) => m.requests));
  const recentReqs = data.stats.recentRequests72h ?? data.stats.totalRequests;
  const recentErrs = data.stats.recentErrors72h ?? data.stats.errorRequests;
  const archivedErrs = data.stats.archivedErrorRequests ?? 0;
  const errorRate = recentReqs > 0 ? ((recentErrs / recentReqs) * 100).toFixed(1) : '0.0';

  const pendingPayments = data.stats.pendingPayments ?? 0;

  return (
    <div className="h-full overflow-y-auto overscroll-contain px-3 py-4 sm:px-4 sm:py-6 md:px-6">
      <div className="mx-auto max-w-6xl space-y-4 pb-6 sm:space-y-5">
        <div className="relative overflow-hidden rounded-2xl border border-[#0B1B3B]/10 bg-[#050914] p-4 text-white shadow-lg sm:rounded-3xl sm:p-5 dark:border-white/10">
          <img
            src="/aetheris-banner.jpg"
            alt="Aetheris AI banner"
            referrerPolicy="no-referrer"
            className="pointer-events-none absolute inset-0 h-full w-full object-cover object-right opacity-85"
          />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#050914]/92 via-[#050914]/65 to-transparent" />
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-3">
            <div>
              <AetherisLogo size={26} className="mb-1.5 [&_span:last-child]:text-white [&_span:last-child]:bg-none" />
              <h1 className="font-display text-lg font-bold tracking-tight text-white sm:text-2xl">
                Admin Dashboard
              </h1>
              <p className="mt-0.5 text-[11.5px] text-slate-200/90 sm:text-xs">
                UPI verification, owner QR setup, platform analytics, models, and users.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex h-9 items-center gap-2 rounded-xl border border-white/20 bg-white/12 px-3.5 text-xs font-semibold text-white backdrop-blur-md transition-colors hover:bg-white/20"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* Segmented Admin Tabs */}
        <div className="inline-flex flex-wrap gap-1 rounded-2xl border border-[#0B1B3B]/10 bg-white p-1 dark:border-slate-800 dark:bg-[#0E1729]">
          <button
            type="button"
            onClick={() => setTab('overview')}
            className={`inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition-colors ${
              tab === 'overview'
                ? 'bg-[#2563EB] text-white'
                : 'text-[#4A5D80] hover:bg-[#EAF1FC] dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            <BarChart3 className="h-3.5 w-3.5" />
            Overview
          </button>
          <button
            type="button"
            onClick={() => setTab('payments')}
            className={`inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition-colors ${
              tab === 'payments'
                ? 'bg-[#2563EB] text-white'
                : 'text-[#4A5D80] hover:bg-[#EAF1FC] dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            <CreditCard className="h-3.5 w-3.5" />
            UPI Payments &amp; Verification
            {pendingPayments > 0 && (
              <span className="rounded-full bg-amber-400 px-1.5 py-0.5 text-[10px] font-bold text-[#050914] tabular-nums">
                {pendingPayments}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setTab('traffic')}
            className={`inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition-colors ${
              tab === 'traffic'
                ? 'bg-[#2563EB] text-white'
                : 'text-[#4A5D80] hover:bg-[#EAF1FC] dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            Server Traffic
          </button>
        </div>

        {tab === 'payments' ? (
          <AdminUpiPanel
            onNotify={onNotify}
            onOrdersChanged={() => void load()}
          />
        ) : tab === 'traffic' ? (
          <AdminTrafficPanel onNotify={onNotify} />
        ) : (
        <>
        {/* KPI Strip */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            { label: 'Total Users', value: data.stats.totalUsers, sub: `${data.stats.activeUsers} active · ${(data.stats.plusSubscribers ?? 0) + (data.stats.proSubscribers ?? 0)} paid` },
            { label: 'Conversations', value: data.stats.totalConversations, sub: `${data.stats.totalMessages} messages` },
            { label: 'Revenue (INR)', value: `₹${(data.stats.totalRevenueInr ?? 0).toLocaleString('en-IN')}`, sub: `${data.stats.plusSubscribers ?? 0} Plus · ${data.stats.proSubscribers ?? 0} Pro` },
            {
              label: 'Error Rate (72h)',
              value: `${errorRate}%`,
              sub:
                archivedErrs > 0
                  ? `${recentErrs} recent · ${archivedErrs} legacy archived`
                  : `${recentErrs} errors in ${recentReqs} recent`,
              healthy: recentErrs === 0,
            },
          ].map((kpi) => (
            <div
              key={kpi.label}
              className="rounded-2xl border border-[#0B1B3B]/10 bg-white p-5 dark:border-slate-800 dark:bg-[#0E1729]"
            >
              <div className="text-xs font-medium text-[#4A5D80] dark:text-slate-400">
                {kpi.label}
              </div>
              <div
                className={`mt-2 font-display text-2xl font-bold tabular-nums ${
                  'healthy' in kpi && kpi.healthy
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-[#0B1B3B] dark:text-white'
                }`}
              >
                {kpi.value}
              </div>
              <div className="mt-1 text-xs text-[#7B8EAD] tabular-nums dark:text-slate-500">
                {kpi.sub}
              </div>
            </div>
          ))}
        </div>

        {/* Model Usage Analytics */}
        <section className="rounded-2xl border border-[#0B1B3B]/10 bg-white p-6 dark:border-slate-800 dark:bg-[#0E1729]">
          <h2 className="font-display text-base font-semibold text-[#0B1B3B] dark:text-white">
            Model Usage Breakdown
          </h2>
          {data.modelBreakdown.length === 0 ? (
            <p className="mt-4 text-sm text-[#7B8EAD] dark:text-slate-400">
              No model requests recorded yet.
            </p>
          ) : (
            <div className="mt-4 space-y-3.5">
              {data.modelBreakdown.map((item) => (
                <div key={item.model} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-mono font-medium text-[#0B1B3B] dark:text-slate-200">
                      {item.model}
                    </span>
                    <span className="font-mono tabular-nums text-[#4A5D80] dark:text-slate-400">
                      {item.requests} req · {item.errors ?? 0} err · {item.tokens.toLocaleString()} tok · {item.avgLatencyMs}ms avg
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-[#EDF3FB] dark:bg-slate-800">
                    <div
                      className="h-full rounded-full bg-[#1D4ED8] dark:bg-blue-500"
                      style={{ width: `${Math.max(4, (item.requests / maxModelRequests) * 100)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Model Configuration Table */}
        <section className="overflow-hidden rounded-2xl border border-[#0B1B3B]/10 bg-white dark:border-slate-800 dark:bg-[#0E1729]">
          <div className="border-b border-[#0B1B3B]/8 px-6 py-4 dark:border-slate-800">
            <h2 className="font-display text-base font-semibold text-[#0B1B3B] dark:text-white">
              Model Configuration &amp; Limits
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F6F9FD] text-[#4A5D80] dark:bg-[#101C31] dark:text-slate-400">
                <tr>
                  <th className="px-6 py-3 font-semibold">Model</th>
                  <th className="px-4 py-3 font-semibold">Tier</th>
                  <th className="px-4 py-3 font-semibold text-right">Daily Limit</th>
                  <th className="px-6 py-3 font-semibold text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#0B1B3B]/8 dark:divide-slate-800">
                {data.modelConfigs.map((m) => (
                  <tr key={m.modelId} className="hover:bg-[#F8FBFF] dark:hover:bg-slate-800/40">
                    <td className="px-6 py-3">
                      <div className="font-semibold text-[#0B1B3B] dark:text-white">
                        {m.displayName}
                      </div>
                      <div className="font-mono text-[11px] text-[#7B8EAD]">{m.modelId}</div>
                    </td>
                    <td className="px-4 py-3 capitalize text-[#4A5D80] dark:text-slate-300">
                      {m.tier}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#0B1B3B] dark:text-slate-200">
                      {m.dailyLimit}
                    </td>
                    <td className="px-6 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => void toggleModelEnabled(m)}
                        className={`rounded-lg px-3 py-1 font-semibold transition-colors ${
                          m.enabled
                            ? 'bg-[#EAF1FC] text-[#1D4ED8] hover:bg-[#DCE7FA] dark:bg-[#162747] dark:text-blue-300'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-400'
                        }`}
                      >
                        {m.enabled ? 'Enabled' : 'Disabled'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* User Management */}
        <section className="overflow-hidden rounded-2xl border border-[#0B1B3B]/10 bg-white dark:border-slate-800 dark:bg-[#0E1729]">
          <div className="border-b border-[#0B1B3B]/8 px-6 py-4 dark:border-slate-800">
            <h2 className="font-display text-base font-semibold text-[#0B1B3B] dark:text-white">
              Registered Users
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F6F9FD] text-[#4A5D80] dark:bg-[#101C31] dark:text-slate-400">
                <tr>
                  <th className="px-6 py-3 font-semibold">User</th>
                  <th className="px-4 py-3 font-semibold">Role</th>
                  <th className="px-4 py-3 font-semibold text-right">Chats</th>
                  <th className="px-4 py-3 font-semibold">Last Active</th>
                  <th className="px-6 py-3 font-semibold text-right">Account</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#0B1B3B]/8 dark:divide-slate-800">
                {data.users.map((u) => (
                  <tr key={u.id} className="hover:bg-[#F8FBFF] dark:hover:bg-slate-800/40">
                    <td className="px-6 py-3">
                      <div className="font-semibold text-[#0B1B3B] dark:text-white">
                        {u.displayName || 'User'}
                      </div>
                      <div className="text-[11px] text-[#7B8EAD]">{u.email}</div>
                    </td>
                    <td className="px-4 py-3 capitalize text-[#4A5D80] dark:text-slate-300">
                      {u.role}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#0B1B3B] dark:text-slate-200">
                      {u.conversationCount}
                    </td>
                    <td className="px-4 py-3 text-[#4A5D80] dark:text-slate-400">
                      {formatRelativeDate(u.lastSeenAt)}
                    </td>
                    <td className="px-6 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => void toggleUserActive(u.id, u.isActive)}
                        className={`rounded-lg px-3 py-1 font-semibold transition-colors ${
                          u.isActive
                            ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:text-emerald-300'
                            : 'bg-red-50 text-red-700 hover:bg-red-100 dark:bg-red-950/50 dark:text-red-300'
                        }`}
                      >
                        {u.isActive ? 'Active' : 'Suspended'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Error Monitoring */}
        <section className="rounded-2xl border border-[#0B1B3B]/10 bg-white p-6 dark:border-slate-800 dark:bg-[#0E1729]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-[#0B1B3B] dark:text-white">
                Error Log
              </h2>
              <p className="mt-0.5 text-xs text-[#7B8EAD] dark:text-slate-400">
                {recentErrs === 0
                  ? 'All active models are operating at 0.0% error rate over the last 72 hours.'
                  : `${recentErrs} active error${recentErrs === 1 ? '' : 's'} recorded in the last 72 hours.`}
              </p>
            </div>
            {data.recentErrors.length > 0 && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={clearingErrors}
                  onClick={() => void clearErrors('all')}
                  className="rounded-lg border border-[#0B1B3B]/12 bg-[#F6F9FD] px-3 py-1.5 text-xs font-semibold text-[#0B1B3B] transition-colors hover:bg-[#EAF1FC] disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  {clearingErrors ? 'Clearing...' : 'Clear Error Log'}
                </button>
              </div>
            )}
          </div>
          {data.recentErrors.length === 0 ? (
            <p className="mt-3 text-xs text-[#7B8EAD] dark:text-slate-400">
              No errors logged. System health is nominal.
            </p>
          ) : (
            <div className="mt-3 space-y-2">
              {data.recentErrors.map((err) => (
                <div
                  key={err.id}
                  className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs ${
                    err.isLegacy
                      ? 'border-slate-200 bg-slate-50/70 text-slate-700 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-300'
                      : 'border-red-100 bg-red-50/60 text-red-900 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-200'
                  }`}
                >
                  <AlertCircle
                    className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                      err.isLegacy
                        ? 'text-slate-500 dark:text-slate-400'
                        : 'text-red-600 dark:text-red-400'
                    }`}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 font-mono font-medium">
                      <span>
                        {err.model} · {err.mode} · {formatRelativeDate(err.createdAt)}
                      </span>
                      {err.isLegacy && (
                        <span className="rounded bg-slate-200/80 px-1.5 py-0.5 font-sans text-[10px] font-semibold uppercase tracking-wide text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                          Legacy / Resolved
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 opacity-90">{err.errorMessage || 'Unknown error'}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
        </>
        )}
      </div>
    </div>
  );
};
