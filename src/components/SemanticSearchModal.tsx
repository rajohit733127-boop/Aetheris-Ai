import React, { useEffect, useState } from 'react';
import { Search, X, ArrowUpRight, Loader2 } from 'lucide-react';
import { authFetch } from '../lib/firebase';
import { formatRelativeDate } from '../utils/chatUtils';

interface SemanticResult {
  id: number;
  conversationId: number;
  conversationTitle: string;
  role: string;
  snippet: string;
  score: number;
  createdAt: string;
}

interface SemanticSearchModalProps {
  open: boolean;
  isAuthenticated: boolean;
  onClose: () => void;
  onSelectConversation: (conversationId: number) => void;
  onRequestSignIn: () => void;
}

export const SemanticSearchModal: React.FC<SemanticSearchModalProps> = ({
  open,
  isAuthenticated,
  onClose,
  onSelectConversation,
  onRequestSignIn,
}) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SemanticResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searched, setSearched] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    if (!isAuthenticated) {
      onRequestSignIn();
      return;
    }
    setLoading(true);
    setError(null);
    setSearched(true);
    try {
      const res = await authFetch('/api/search/semantic', {
        method: 'POST',
        body: JSON.stringify({ query: query.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Semantic search failed.');
      }
      setResults(Array.isArray(data.results) ? data.results : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to run semantic search.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-[#070E1C]/50 p-4 pt-20"
      role="dialog"
      aria-modal="true"
      aria-labelledby="semantic-search-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl overflow-hidden rounded-2xl border border-[#0B1B3B]/10 bg-white shadow-2xl dark:border-slate-700/70 dark:bg-[#0E1729]">
        <div className="flex items-center justify-between border-b border-[#0B1B3B]/8 px-5 py-4 dark:border-slate-800">
          <div>
            <h2
              id="semantic-search-title"
              className="font-display text-base font-semibold text-[#0B1B3B] dark:text-white"
            >
              Semantic Knowledge Search
            </h2>
            <p className="text-xs text-[#4A5D80] dark:text-slate-400">
              Ranks saved messages by meaning using vector similarity.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close semantic search"
            className="rounded-lg p-1.5 text-[#4A5D80] hover:bg-[#EDF3FB] dark:text-slate-400 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSearch} className="flex items-center gap-2 border-b border-[#0B1B3B]/8 px-5 py-3 dark:border-slate-800">
          <Search className="h-4 w-4 shrink-0 text-[#4A5D80] dark:text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by concept, question, or topic..."
            autoFocus
            className="flex-1 bg-transparent text-sm text-[#0B1B3B] placeholder-[#7B8EAD] focus:outline-none dark:text-white dark:placeholder-slate-500"
          />
          <button
            type="submit"
            disabled={loading || !query.trim()}
            className="rounded-xl bg-[#1D4ED8] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {loading ? 'Matching...' : 'Search'}
          </button>
        </form>

        <div className="max-h-[380px] overflow-y-auto p-5">
          {!isAuthenticated ? (
            <div className="py-10 text-center">
              <p className="text-sm text-[#4A5D80] dark:text-slate-300">
                Sign in with Google to search semantically across your saved conversations.
              </p>
              <button
                type="button"
                onClick={onRequestSignIn}
                className="mt-4 rounded-xl bg-[#1D4ED8] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1E40AF]"
              >
                Sign in to continue
              </button>
            </div>
          ) : loading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-sm text-[#4A5D80] dark:text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin" />
              Computing similarity matches...
            </div>
          ) : error ? (
            <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-200">
              {error}
            </div>
          ) : results.length > 0 ? (
            <div className="divide-y divide-[#0B1B3B]/8 dark:divide-slate-800">
              {results.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onSelectConversation(item.conversationId);
                    onClose();
                  }}
                  className="group flex w-full flex-col gap-1 py-3.5 text-left transition-colors hover:bg-[#F4F8FD] px-2 rounded-lg dark:hover:bg-slate-800/60"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-display text-sm font-semibold text-[#0B1B3B] dark:text-white">
                      {item.conversationTitle}
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono text-xs text-[#1D4ED8] tabular-nums dark:text-blue-400 shrink-0">
                      {(item.score * 100).toFixed(0)}% match
                      <ArrowUpRight className="h-3.5 w-3.5 opacity-0 transition-opacity group-hover:opacity-100" />
                    </span>
                  </div>
                  <p className="line-clamp-2 text-xs leading-relaxed text-[#4A5D80] dark:text-slate-300">
                    {item.snippet}
                  </p>
                  <span className="text-[11px] text-[#7B8EAD] dark:text-slate-500">
                    {item.role === 'user' ? 'Prompt' : 'Response'} · {formatRelativeDate(item.createdAt)}
                  </span>
                </button>
              ))}
            </div>
          ) : searched ? (
            <p className="py-10 text-center text-sm text-[#4A5D80] dark:text-slate-400">
              No matching conversations found yet. Start a few chats first so they can be indexed.
            </p>
          ) : (
            <p className="py-10 text-center text-sm text-[#4A5D80] dark:text-slate-400">
              Try searching for concepts like &ldquo;system architecture trade-offs&rdquo; or &ldquo;linear algebra proofs&rdquo;.
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
