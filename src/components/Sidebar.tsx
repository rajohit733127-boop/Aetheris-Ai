import React, { useState } from 'react';
import {
  Plus,
  Search,
  MessageSquare,
  Bookmark,
  Folder,
  FolderPlus,
  Trash2,
  Settings,
  Shield,
  PanelLeftClose,
  Sparkles,
  LogOut,
  LogIn,
  X,
  Crown,
  Plug,
} from 'lucide-react';
import { AetherisLogo } from './AetherisLogo';
import type { AppUser, AppView, ConversationItem, FolderItem, SubscriptionPlan } from '../types/app';
import { filterConversations, formatRelativeDate } from '../utils/chatUtils';

interface SidebarProps {
  collapsed: boolean;
  mobileOpen: boolean;
  activeView: AppView;
  conversations: ConversationItem[];
  folders: FolderItem[];
  activeConversationId: number | null;
  user: AppUser | null;
  subscriptionPlan?: SubscriptionPlan;
  activePluginsCount?: number;
  isAuthenticated: boolean;
  onToggleCollapse: () => void;
  onCloseMobile: () => void;
  onSelectView: (view: AppView) => void;
  onNewChat: () => void;
  onSelectConversation: (id: number) => void;
  onToggleSaveConversation: (id: number, isSaved: boolean) => void;
  onDeleteConversation: (id: number) => void;
  onCreateFolder: (name: string) => Promise<void>;
  onDeleteFolder: (id: number) => void;
  onOpenSemanticSearch: () => void;
  onOpenAuth: () => void;
  onLogout: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  collapsed,
  mobileOpen,
  activeView,
  conversations,
  folders,
  activeConversationId,
  user,
  subscriptionPlan = 'free',
  activePluginsCount = 0,
  isAuthenticated,
  onToggleCollapse,
  onCloseMobile,
  onSelectView,
  onNewChat,
  onSelectConversation,
  onToggleSaveConversation,
  onDeleteConversation,
  onCreateFolder,
  onDeleteFolder,
  onOpenSemanticSearch,
  onOpenAuth,
  onLogout,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [savedOnly, setSavedOnly] = useState(false);
  const [selectedFolderId, setSelectedFolderId] = useState<number | null>(null);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');

  const filtered = filterConversations(conversations, searchQuery, {
    savedOnly,
    folderId: selectedFolderId,
  });

  const handleCreateFolderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    await onCreateFolder(newFolderName.trim());
    setNewFolderName('');
    setCreatingFolder(false);
  };

  const navItems: Array<{ id: AppView; label: string; icon: React.ReactNode; badge?: string }> = [
    { id: 'chat', label: 'Chat', icon: <MessageSquare className="h-4 w-4 shrink-0" /> },
    {
      id: 'plugins',
      label: 'Plugins',
      icon: <Plug className="h-4 w-4 shrink-0 text-emerald-500 dark:text-emerald-300" />,
      badge: activePluginsCount > 0 ? String(activePluginsCount) : undefined,
    },
    {
      id: 'billing',
      label: 'Plans & Billing',
      icon: <Crown className="h-4 w-4 shrink-0 text-amber-500 dark:text-amber-300" />,
      badge: subscriptionPlan === 'free' ? '₹150+' : subscriptionPlan.toUpperCase(),
    },
  ];

  const sidebarBody = (
    <div className="flex h-full flex-col bg-[#F7FAFE] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-[#0B1B3B] dark:bg-[#050914] dark:text-[#EEF3FF]">
      {/* Brand header */}
      <div className="flex h-16 items-center justify-between px-4">
        {!collapsed ? (
          <AetherisLogo size={28} />
        ) : (
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label="Expand sidebar"
            className="mx-auto flex h-9 w-9 items-center justify-center rounded-lg hover:bg-[#EDF3FB] dark:hover:bg-slate-800"
          >
            <AetherisLogo size={24} showText={false} />
          </button>
        )}
        {!collapsed && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label="Collapse sidebar"
              className="hidden rounded-lg p-1.5 text-[#4A5D80] transition-colors hover:bg-[#EDF3FB] hover:text-[#0B1B3B] lg:inline-flex dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close navigation menu"
              className="rounded-lg p-1.5 text-[#4A5D80] hover:bg-[#EDF3FB] lg:hidden dark:text-slate-400 dark:hover:bg-slate-800"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>

      {/* Primary New Chat action */}
      <div className="px-3.5 pb-3 pt-1">
        <button
          type="button"
          onClick={() => {
            onNewChat();
            onCloseMobile();
          }}
          aria-label="Start new chat"
          className={`flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#1D4ED8] via-[#2563EB] to-[#6366F1] text-sm font-semibold text-white shadow-[0_8px_24px_rgba(37,99,235,0.3)] transition-all hover:brightness-110 hover:shadow-[0_10px_28px_rgba(79,70,229,0.38)] ${
            collapsed ? 'h-10 px-0' : 'h-11 px-4'
          }`}
        >
          <Plus className="h-4 w-4 shrink-0" />
          {!collapsed && <span className="whitespace-nowrap">New Chat</span>}
        </button>
      </div>

      {/* Workspace views */}
      <nav aria-label="Workspace sections" className="px-2.5 space-y-0.5">
        {navItems.map((item) => {
          const active = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectView(item.id);
                onCloseMobile();
              }}
              aria-label={item.label}
              className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-[13.5px] font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[#EAF1FC] text-[#1D4ED8] dark:bg-[#162747] dark:text-blue-300'
                  : 'text-[#4A5D80] hover:bg-[#F3F7FD] hover:text-[#0B1B3B] dark:text-slate-300 dark:hover:bg-slate-800/60 dark:hover:text-white'
              } ${collapsed ? 'justify-center px-0' : ''}`}
            >
              {item.icon}
              {!collapsed && <span className="flex-1 truncate text-left">{item.label}</span>}
              {!collapsed && item.badge && (
                <span
                  className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                    item.id === 'plugins'
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : subscriptionPlan === 'pro'
                      ? 'bg-indigo-500/20 text-indigo-700 dark:text-indigo-200'
                      : subscriptionPlan === 'plus'
                      ? 'bg-sky-500/20 text-sky-700 dark:text-sky-200'
                      : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Search & History (hidden when collapsed) */}
      {!collapsed && (
        <div className="mt-4 flex min-h-0 flex-1 flex-col border-t border-[#0B1B3B]/8 pt-3.5 dark:border-white/[0.06]">
          <div className="px-3 flex items-center gap-1.5">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#7B8EAD]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search chats..."
                aria-label="Search conversation history"
                className="h-8 w-full rounded-lg border border-[#0B1B3B]/10 bg-[#F6F9FD] pl-8 pr-2.5 text-xs text-[#0B1B3B] placeholder-[#7B8EAD] focus:border-[#1D4ED8] focus:outline-none dark:border-slate-700/70 dark:bg-[#101C31] dark:text-white dark:placeholder-slate-500"
              />
            </div>
            <button
              type="button"
              onClick={onOpenSemanticSearch}
              title="Semantic Search"
              aria-label="Open semantic search"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#0B1B3B]/10 bg-[#F6F9FD] text-[#1D4ED8] transition-colors hover:bg-[#EAF1FC] dark:border-slate-700/70 dark:bg-[#101C31] dark:text-blue-400 dark:hover:bg-slate-800"
            >
              <Sparkles className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Filter toggles */}
          <div className="mt-2.5 flex items-center gap-1 px-3">
            <button
              type="button"
              onClick={() => {
                setSavedOnly(false);
                setSelectedFolderId(null);
              }}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                !savedOnly && selectedFolderId === null
                  ? 'bg-[#EAF1FC] text-[#1D4ED8] dark:bg-[#162747] dark:text-blue-300'
                  : 'text-[#4A5D80] hover:text-[#0B1B3B] dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              Recent
            </button>
            <button
              type="button"
              onClick={() => {
                setSavedOnly(true);
                setSelectedFolderId(null);
              }}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                savedOnly
                  ? 'bg-[#EAF1FC] text-[#1D4ED8] dark:bg-[#162747] dark:text-blue-300'
                  : 'text-[#4A5D80] hover:text-[#0B1B3B] dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              <Bookmark className="h-3 w-3" />
              Saved
            </button>
          </div>

          {/* Folders */}
          <div className="mt-3 px-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold tracking-wide text-[#7B8EAD] dark:text-slate-400">
                Folders
              </span>
              {isAuthenticated && (
                <button
                  type="button"
                  onClick={() => setCreatingFolder((v) => !v)}
                  aria-label="Create conversation folder"
                  className="rounded p-1 text-[#4A5D80] hover:bg-[#EDF3FB] dark:text-slate-400 dark:hover:bg-slate-800"
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {creatingFolder && (
              <form onSubmit={handleCreateFolderSubmit} className="mt-1.5 flex gap-1">
                <input
                  type="text"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  placeholder="Folder name"
                  autoFocus
                  className="h-7 flex-1 rounded-md border border-[#0B1B3B]/15 bg-white px-2 text-xs focus:border-[#1D4ED8] focus:outline-none dark:border-slate-700 dark:bg-[#101C31] dark:text-white"
                />
                <button
                  type="submit"
                  className="h-7 rounded-md bg-[#1D4ED8] px-2 text-xs font-medium text-white hover:bg-[#1E40AF]"
                >
                  Add
                </button>
              </form>
            )}

            {folders.length > 0 && (
              <div className="mt-1 space-y-0.5">
                {folders.map((folder) => {
                  const active = selectedFolderId === folder.id;
                  return (
                    <div
                      key={folder.id}
                      className={`group flex items-center justify-between rounded-lg px-2 py-1.5 text-xs transition-colors ${
                        active
                          ? 'bg-[#EAF1FC] text-[#1D4ED8] dark:bg-[#162747] dark:text-blue-300'
                          : 'text-[#4A5D80] hover:bg-[#F3F7FD] dark:text-slate-300 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedFolderId(active ? null : folder.id);
                          setSavedOnly(false);
                        }}
                        className="flex flex-1 items-center gap-2 truncate text-left"
                      >
                        <Folder className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{folder.name}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteFolder(folder.id)}
                        aria-label={`Delete folder ${folder.name}`}
                        className="opacity-0 rounded p-0.5 text-[#7B8EAD] transition-opacity hover:text-red-600 group-hover:opacity-100"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Conversation list with subtle vertical guide rail */}
          <div className="mt-3 flex-1 overflow-y-auto px-3 pb-2">
            {!isAuthenticated ? (
              <p className="ml-2 border-l border-[#0B1B3B]/10 pl-3 py-3 text-xs leading-relaxed text-[#7B8EAD] dark:border-white/10 dark:text-slate-400">
                Sign in with Email or Google to save conversations across sessions and organize folders.
              </p>
            ) : filtered.length === 0 ? (
              <p className="ml-2 border-l border-[#0B1B3B]/10 pl-3 py-3 text-xs text-[#7B8EAD] dark:border-white/10 dark:text-slate-400">
                {searchQuery ? 'No matching chats.' : savedOnly ? 'No saved chats yet.' : 'Your recent chats will appear here.'}
              </p>
            ) : (
              <div className="ml-2 space-y-0.5 border-l border-[#0B1B3B]/10 pl-2.5 dark:border-white/10">
              {filtered.map((conv) => {
                const isActive = activeView === 'chat' && activeConversationId === conv.id;
                return (
                  <div
                    key={conv.id}
                    className={`group flex items-center gap-1 rounded-xl px-2 py-1.5 transition-colors ${
                      isActive
                        ? 'bg-[#EAF1FC] text-[#0B1B3B] dark:bg-[#162747] dark:text-white'
                        : 'text-[#314466] hover:bg-[#F3F7FD] dark:text-slate-300 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectConversation(conv.id);
                        onCloseMobile();
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="truncate text-[13px] font-medium leading-snug">
                        {conv.title}
                      </div>
                      <div className="truncate text-[11px] text-[#7B8EAD] dark:text-slate-400">
                        {formatRelativeDate(conv.updatedAt)}
                      </div>
                    </button>
                    <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                      <button
                        type="button"
                        onClick={() => onToggleSaveConversation(conv.id, !conv.isSaved)}
                        aria-label={conv.isSaved ? `Unsave ${conv.title}` : `Save ${conv.title}`}
                        className={`rounded p-1 hover:bg-white/70 dark:hover:bg-slate-700 ${
                          conv.isSaved ? 'text-[#1D4ED8] dark:text-blue-400 opacity-100' : 'text-[#7B8EAD]'
                        }`}
                      >
                        <Bookmark className="h-3.5 w-3.5" fill={conv.isSaved ? 'currentColor' : 'none'} />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteConversation(conv.id)}
                        aria-label={`Delete ${conv.title}`}
                        className="rounded p-1 text-[#7B8EAD] hover:bg-white/70 hover:text-red-600 dark:hover:bg-slate-700"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Bottom utilities & profile */}
      <div className="mt-auto border-t border-[#0B1B3B]/8 p-3 space-y-1 dark:border-white/[0.06]">
        <button
          type="button"
          onClick={() => {
            onSelectView('settings');
            onCloseMobile();
          }}
          aria-label="Settings"
          className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-[13px] font-medium transition-colors whitespace-nowrap ${
            activeView === 'settings'
              ? 'bg-[#EAF1FC] text-[#1D4ED8] dark:bg-[#162747] dark:text-blue-300'
              : 'text-[#4A5D80] hover:bg-[#F3F7FD] hover:text-[#0B1B3B] dark:text-slate-300 dark:hover:bg-slate-800/60'
          } ${collapsed ? 'justify-center px-0' : ''}`}
        >
          <Settings className="h-4 w-4 shrink-0" />
          {!collapsed && <span>Settings</span>}
        </button>

        {user?.role === 'admin' && (
          <button
            type="button"
            onClick={() => {
              onSelectView('admin');
              onCloseMobile();
            }}
            aria-label="Admin Dashboard"
            className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-[13px] font-medium transition-colors whitespace-nowrap ${
              activeView === 'admin'
                ? 'bg-[#EAF1FC] text-[#1D4ED8] dark:bg-[#162747] dark:text-blue-300'
                : 'text-[#4A5D80] hover:bg-[#F3F7FD] hover:text-[#0B1B3B] dark:text-slate-300 dark:hover:bg-slate-800/60'
            } ${collapsed ? 'justify-center px-0' : ''}`}
          >
            <Shield className="h-4 w-4 shrink-0" />
            {!collapsed && <span>Admin</span>}
          </button>
        )}

        {isAuthenticated && user ? (
          <div className={`flex items-center gap-2.5 rounded-xl px-2 py-2 ${collapsed ? 'justify-center px-0' : ''}`}>
            {user.photoUrl ? (
              <img
                src={user.photoUrl}
                alt={user.displayName || user.email}
                referrerPolicy="no-referrer"
                className="h-8 w-8 shrink-0 rounded-full object-cover border border-[#0B1B3B]/10"
              />
            ) : (
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#1D4ED8] text-xs font-bold text-white">
                {(user.displayName || user.email || 'U').slice(0, 1).toUpperCase()}
              </div>
            )}
            {!collapsed && (
              <>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-xs font-semibold text-[#0B1B3B] dark:text-white">
                      {user.displayName || 'Workspace User'}
                    </span>
                    <span
                      className={`shrink-0 rounded px-1 py-0.5 text-[9px] font-bold uppercase ${
                        subscriptionPlan === 'pro'
                          ? 'bg-indigo-500/20 text-indigo-700 dark:text-indigo-200'
                          : subscriptionPlan === 'plus'
                          ? 'bg-sky-500/20 text-sky-700 dark:text-sky-200'
                          : 'bg-slate-200 text-slate-600 dark:bg-white/10 dark:text-slate-300'
                      }`}
                    >
                      {subscriptionPlan}
                    </span>
                  </div>
                  <div className="truncate text-[11px] text-[#7B8EAD] dark:text-slate-400">
                    {user.email}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onLogout}
                  aria-label="Sign out"
                  title="Sign out"
                  className="rounded-lg p-1.5 text-[#4A5D80] hover:bg-[#EDF3FB] hover:text-red-600 dark:text-slate-400 dark:hover:bg-slate-800"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </>
            )}
          </div>
        ) : (
          <button
            type="button"
            onClick={onOpenAuth}
            aria-label="Sign in or create account"
            className={`flex w-full items-center gap-2.5 rounded-xl border border-[#0B1B3B]/12 px-2.5 py-2 text-[13px] font-medium text-[#0B1B3B] transition-colors hover:bg-[#F3F7FD] dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800 ${
              collapsed ? 'justify-center px-0' : ''
            }`}
          >
            <LogIn className="h-4 w-4 shrink-0 text-[#1D4ED8] dark:text-blue-400" />
            {!collapsed && <span>Sign in</span>}
          </button>
        )}

        {!collapsed && (
          <div className="px-2.5 pt-1.5 leading-snug">
            <p className="text-[11.5px] font-semibold text-[#1D4ED8] dark:text-sky-300">
              Made by Rohit Roy
            </p>
            <p className="text-[10.5px] text-[#4A5D80] dark:text-slate-400">
              PM Shri Jawahar Navodaya Vidyalaya
            </p>
            <p className="text-[10.5px] font-medium text-[#647899] dark:text-slate-400/90">
              Class VIII
            </p>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop rail */}
      <aside
        className={`hidden h-[100dvh] shrink-0 transition-all duration-200 lg:block ${
          collapsed ? 'w-[70px]' : 'w-[272px]'
        }`}
      >
        {sidebarBody}
      </aside>

      {/* Mobile slide-over */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-[#070E1C]/50"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 h-full w-[280px] max-w-[85vw] border-r border-[#0B1B3B]/10 shadow-2xl dark:border-slate-800">
            {sidebarBody}
          </aside>
        </div>
      )}
    </>
  );
};
