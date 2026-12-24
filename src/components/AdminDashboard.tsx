import React, { useEffect, useState } from 'react';
import { RefreshCw, AlertCircle, Shield } from 'lucide-react';
import { authFetch } from '../lib/firebase';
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
  };
  modelBreakdown: Array<{
    model: string;
    requests: number;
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
  const [error, setError] = useState<string | null>(null);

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

  const totalTokens = (data.stats.totalPromptTokens || 0) + (data.stats.totalCompletionTokens || 0);
  const maxModelRequests = Math.max(1, ...data.modelBreakdown.map((m) => m.requests));
  const errorRate =
    data.stats.totalRequests > 0
      ? ((data.stats.errorRequests / data.stats.totalRequests) * 100).toFixed(1)
      : '0.0';

  return (
    <div className="h-full overflow-y-auto px-4 py-8 md:px-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-[#0B1B3B] md:text-3xl dark:text-white">
              Admin Dashboard
            </h1>
            <p className="mt-1 text-sm text-[#4A5D80] dark:text-slate-300">
              Platform usage, model limits, user management, and error monitoring.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-2 rounded-xl border border-[#0B1B3B]/12 bg-white px-4 py-2 text-xs font-semibold text-[#0B1B3B] hover:bg-[#F3F7FD] dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {/* KPI Strip */}
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {[
            { label: 'Total Users', value: data.stats.totalUsers, sub: `${data.stats.activeUsers} active` },
            { label: 'Conversations', value: data.stats.totalConversations, sub: `${data.stats.totalMessages} messages` },
            { label: 'Tokens Consumed', value: totalTokens.toLocaleString(), sub: `${data.stats.totalRequests} requests` },
            { label: 'Error Rate', value: `${errorRate}%`, sub: `${data.stats.errorRequests} errors logged` },
          ].map((kpi) => (
            <div
              key={kpi.label}
              className="rounded-2xl border border-[#0B1B3B]/10 bg-white p-5 dark:border-slate-800 dark:bg-[#0E1729]"
            >
              <div className="text-xs font-medium text-[#4A5D80] dark:text-slate-400">
                {kpi.label}
              </div>
              <div className="mt-2 font-display text-2xl font-bold tabular-nums text-[#0B1B3B] dark:text-white">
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
                      {item.requests} req · {item.tokens.toLocaleString()} tok · {item.avgLatencyMs}ms avg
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
          <h2 className="font-display text-base font-semibold text-[#0B1B3B] dark:text-white">
            Recent Errors
          </h2>
          {data.recentErrors.length === 0 ? (
            <p className="mt-3 text-xs text-[#7B8EAD] dark:text-slate-400">
              No errors logged. System health is nominal.
            </p>
          ) : (
            <div className="mt-3 space-y-2">
              {data.recentErrors.map((err) => (
                <div
                  key={err.id}
                  className="flex items-start gap-2.5 rounded-xl border border-red-100 bg-red-50/60 px-3.5 py-2.5 text-xs text-red-900 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-200"
                >
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600 dark:text-red-400" />
                  <div className="min-w-0 flex-1">
                    <div className="font-mono font-medium">
                      {err.model} · {err.mode} · {formatRelativeDate(err.createdAt)}
                    </div>
                    <p className="mt-0.5 opacity-90">{err.errorMessage || 'Unknown error'}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
