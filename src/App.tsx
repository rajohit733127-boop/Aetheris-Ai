import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import {
  Menu,
  PanelLeftOpen,
  Plus,
  Sun,
  Moon,
  Search,
  ChevronDown,
  MessageSquare,
  Settings,
} from 'lucide-react';
import {
  authFetch,
  getStoredSessionToken,
  getWorkspaceAccessToken,
  logOutUser,
  setStoredSessionToken,
  signInWithEmail,
  signInWithGoogle,
  signUpWithEmail,
  subscribeToAuth,
} from './lib/firebase';
import { AetherisLogo } from './components/AetherisLogo';
import { Sidebar } from './components/Sidebar';
import { ChatView } from './components/ChatView';
import { SettingsView } from './components/SettingsView';
import { AdminDashboard } from './components/AdminDashboard';
import { SemanticSearchModal } from './components/SemanticSearchModal';
import { AuthModal } from './components/AuthModal';
import { ConfirmDialog } from './components/ConfirmDialog';
import { ToastHost } from './components/ToastHost';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import {
  CHAT_MODEL_IDS,
  type AppUser,
  type AppView,
  type AttachmentItem,
  type ChatMessage,
  type ChatMode,
  type CitationItem,
  type ConversationItem,
  type FolderItem,
  type ModelConfigItem,
  type ToastItem,
  type UserSettingsData,
} from './types/app';
import { buildConversationTitle, buildSlidesFromMessages } from './utils/chatUtils';
import { detectImageIntent, type ImageDesignPayload } from './utils/imageEditor';

const FALLBACK_MODELS: ModelConfigItem[] = [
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

const DEFAULT_SETTINGS: UserSettingsData = {
  theme: 'dark',
  language: 'en',
  defaultModel: 'gemini-helium',
  defaultMode: 'chat',
  systemInstruction: '',
  saveHistory: true,
  streamingEnabled: true,
};

interface PendingConfirm {
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  action: () => Promise<void>;
}

export default function App() {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeView, setActiveView] = useState<AppView>('chat');

  const [models, setModels] = useState<ModelConfigItem[]>(FALLBACK_MODELS);
  const [selectedModel, setSelectedModel] = useState('gemini-helium');
  const [selectedMode, setSelectedMode] = useState<ChatMode>('chat');

  const [user, setUser] = useState<AppUser | null>(null);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [settings, setSettings] = useState<UserSettingsData>(() => {
    try {
      const savedTheme = localStorage.getItem('aetheris-theme');
      if (savedTheme === 'dark' || savedTheme === 'light') {
        return { ...DEFAULT_SETTINGS, theme: savedTheme };
      }
    } catch {
      // ignore storage errors
    }
    return DEFAULT_SETTINGS;
  });

  const [folders, setFolders] = useState<FolderItem[]>([]);
  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<number | null>(null);
  const [activeConversationTitle, setActiveConversationTitle] = useState('');
  const [activeIsSaved, setActiveIsSaved] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);

  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingThinking, setStreamingThinking] = useState('');
  const abortRef = useRef<AbortController | null>(null);

  const [semanticOpen, setSemanticOpen] = useState(false);
  const [confirmState, setConfirmState] = useState<PendingConfirm | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const notify = useCallback(
    (message: string, type: 'info' | 'success' | 'error' = 'info') => {
      const id = `${Date.now()}-${Math.random()}`;
      setToasts((prev) => [...prev.slice(-3), { id, message, type }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4200);
    },
    [],
  );

  // Sync Tailwind v4 .dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('aetheris-theme', settings.theme);
    } catch {
      // ignore storage errors
    }
  }, [settings.theme]);

  const loadModels = useCallback(async () => {
    try {
      const res = await fetch('/api/models', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.models) && data.models.length > 0) {
        const apiById = new Map<string, ModelConfigItem>(
          data.models.map((m: ModelConfigItem) => [m.modelId, m]),
        );
        const fallbackIds = new Set(FALLBACK_MODELS.map((m) => m.modelId));
        const merged: ModelConfigItem[] = FALLBACK_MODELS.map(
          (def) => apiById.get(def.modelId) ?? def,
        );
        for (const m of data.models as ModelConfigItem[]) {
          if (!fallbackIds.has(m.modelId)) merged.push(m);
        }
        setModels(merged);
      }
    } catch {
      // Keep fallback models on network error
    }
  }, []);

  const loadUserWorkspace = useCallback(async () => {
    try {
      const [meRes, convRes, folderRes] = await Promise.all([
        authFetch('/api/me'),
        authFetch('/api/conversations'),
        authFetch('/api/folders'),
      ]);
      if (meRes.ok) {
        const me = await meRes.json();
        if (me.user) setUser(me.user);
        if (me.settings) {
          const nextSettings: UserSettingsData = {
            theme: me.settings.theme === 'dark' ? 'dark' : 'light',
            language: me.settings.language || 'en',
            defaultModel: me.settings.defaultModel || 'gemini-helium',
            defaultMode: (me.settings.defaultMode || 'chat') as ChatMode,
            systemInstruction: me.settings.systemInstruction || '',
            saveHistory: me.settings.saveHistory ?? true,
            streamingEnabled: me.settings.streamingEnabled ?? true,
          };
          setSettings(nextSettings);
          setSelectedModel(nextSettings.defaultModel);
          setSelectedMode(nextSettings.defaultMode);
        }
      }
      if (convRes.ok) {
        const convJson = await convRes.json();
        setConversations(Array.isArray(convJson.conversations) ? convJson.conversations : []);
      }
      if (folderRes.ok) {
        const folderJson = await folderRes.json();
        setFolders(Array.isArray(folderJson.folders) ? folderJson.folders : []);
      }
    } catch {
      notify('Could not sync workspace data right now.', 'error');
    }
  }, [notify]);

  useEffect(() => {
    void loadModels();
    const unsub = subscribeToAuth((fbUser) => {
      if (fbUser) {
        setIsAuthenticated(true);
        void loadUserWorkspace();
      } else {
        const storedToken = getStoredSessionToken();
        if (storedToken) {
          // Verify existing email/password session against PostgreSQL
          authFetch('/api/me')
            .then(async (res) => {
              if (res.ok) {
                setIsAuthenticated(true);
                await loadUserWorkspace();
              } else {
                setStoredSessionToken(null);
                setIsAuthenticated(false);
                setUser(null);
              }
            })
            .catch(() => {
              setIsAuthenticated(false);
              setUser(null);
            });
        } else {
          setIsAuthenticated(false);
          setUser(null);
          setConversations([]);
          setFolders([]);
        }
      }
    });
    return unsub;
  }, [loadModels, loadUserWorkspace]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSemanticOpen(true);
      } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        handleNewChat();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const handleGoogleSignIn = async () => {
    setAuthLoading(true);
    setAuthNotice(null);
    try {
      await signInWithGoogle();
      setIsAuthenticated(true);
      await loadUserWorkspace();
      notify('Signed in with Google.', 'success');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleEmailSignIn = async (email: string, password: string) => {
    setAuthLoading(true);
    setAuthNotice(null);
    try {
      const data = await signInWithEmail(email, password);
      if (data.user) setUser(data.user as unknown as AppUser);
      setIsAuthenticated(true);
      await loadUserWorkspace();
      notify('Signed in with email.', 'success');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleEmailSignUp = async (name: string, email: string, password: string) => {
    setAuthLoading(true);
    setAuthNotice(null);
    try {
      const data = await signUpWithEmail(name, email, password);
      if (data.user) setUser(data.user as unknown as AppUser);
      setIsAuthenticated(true);
      await loadUserWorkspace();
      notify('Account created and signed in!', 'success');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = async () => {
    await logOutUser();
    setIsAuthenticated(false);
    setUser(null);
    setConversations([]);
    setFolders([]);
    setActiveConversationId(null);
    setActiveConversationTitle('');
    setActiveIsSaved(false);
    setMessages([]);
    if (activeView === 'admin') setActiveView('chat');
    notify('Signed out.', 'info');
  };

  const handleNewChat = () => {
    abortRef.current?.abort();
    setIsStreaming(false);
    setStreamingThinking('');
    setActiveConversationId(null);
    setActiveConversationTitle('');
    setActiveIsSaved(false);
    setMessages([]);
    setActiveView('chat');
  };

  const handleSelectConversation = async (id: number) => {
    try {
      const res = await authFetch(`/api/conversations/${id}`);
      if (!res.ok) throw new Error('Unable to load conversation.');
      const data = await res.json();
      setActiveConversationId(data.conversation.id);
      setActiveConversationTitle(data.conversation.title);
      setActiveIsSaved(Boolean(data.conversation.isSaved));
      setSelectedModel(data.conversation.model || 'gemini-helium');
      setSelectedMode((data.conversation.mode || 'chat') as ChatMode);
      setMessages(Array.isArray(data.messages) ? data.messages : []);
      setActiveView('chat');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to open chat.', 'error');
    }
  };

  const handleSendMessage = async (
    text: string,
    attachments: AttachmentItem[],
    editIndex?: number,
  ) => {
    if (isStreaming) return;
    const baseHistory = typeof editIndex === 'number' ? messages.slice(0, editIndex) : messages;
    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: text || `Attached: ${attachments.map((a) => a.name).join(', ')}`,
      attachments: attachments.length > 0 ? attachments : null,
      model: selectedModel,
      mode: selectedMode,
      createdAt: new Date().toISOString(),
    };
    const asstId = `a-${Date.now()}`;
    const placeholderMsg: ChatMessage = {
      id: asstId,
      role: 'assistant',
      content: '',
      thinking: '',
      model: selectedModel,
      mode: selectedMode,
      createdAt: new Date().toISOString(),
    };

    if (!activeConversationTitle) {
      setActiveConversationTitle(buildConversationTitle(userMsg.content));
    }
    setMessages([...baseHistory, userMsg, placeholderMsg]);
    setIsStreaming(true);
    setStreamingThinking('');

    // Grab geolocation when Maps mode is selected (best-effort)
    let location: { latitude: number; longitude: number } | undefined;
    if (selectedMode === 'maps' && 'geolocation' in navigator) {
      location = await new Promise((resolve) => {
        navigator.geolocation.getCurrentPosition(
          (pos) => resolve({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }),
          () => resolve(undefined),
          { timeout: 2500 },
        );
      });
    }

    // Check if this turn should invoke the free-tier Image Design / Photo Redesign engine
    const currentImageAtt = attachments.find((a) => a.kind === 'image' && a.dataBase64);
    const previousImageAtt = [...baseHistory]
      .reverse()
      .flatMap((m) => m.attachments || [])
      .find((a) => a?.kind === 'image' && a?.dataBase64);
    const targetImageAtt = currentImageAtt || previousImageAtt;
    const detectedIntent =
      selectedMode === 'image'
        ? targetImageAtt
          ? /\b(svg|vector|logo|redraw\s+as|flat\s+illustration)\b/i.test(text)
            ? 'vector_design'
            : 'edit_photo'
          : 'vector_design'
        : detectImageIntent(text, Boolean(targetImageAtt));

    const controller = new AbortController();
    abortRef.current = controller;

    if (detectedIntent) {
      try {
        const res = await authFetch('/api/chat/image-design', {
          method: 'POST',
          signal: controller.signal,
          body: JSON.stringify({
            prompt: text,
            action: detectedIntent,
            imageDataBase64: targetImageAtt?.dataBase64 || null,
            mimeType: targetImageAtt?.mimeType || 'image/png',
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || `Image design failed (${res.status})`);
        }
        const sourceImageDataUrl = targetImageAtt?.dataBase64
          ? `data:${targetImageAtt.mimeType || 'image/png'};base64,${targetImageAtt.dataBase64}`
          : undefined;
        const design: ImageDesignPayload = {
          action: data.action,
          summary: data.summary,
          edits: data.edits,
          svg: data.svg,
          width: data.width,
          height: data.height,
          model: data.model,
          sourceImageDataUrl,
        };
        setMessages((prev) =>
          prev.map((m) =>
            m.id === asstId
              ? {
                  ...m,
                  content:
                    data.summary ||
                    (data.action === 'edit_photo'
                      ? 'Here is your redesigned image. Click **Adjust** to fine-tune sliders, text, or export as PNG/JPG.'
                      : 'Here is your generated vector graphic. Export it as **SVG** or **PNG (2x)** below.'),
                  model: data.model || 'gemini-helium',
                  mode: 'image',
                  imageDesign: design,
                }
              : m,
          ),
        );
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') {
          notify('Design generation stopped.', 'info');
        } else {
          const msg = err instanceof Error ? err.message : 'Unable to generate design.';
          setMessages((prev) =>
            prev.map((m) =>
              m.id === asstId
                ? { ...m, content: `Unable to complete image design request: ${msg}` }
                : m,
            ),
          );
          notify(msg, 'error');
        }
      } finally {
        setIsStreaming(false);
        setStreamingThinking('');
        abortRef.current = null;
      }
      return;
    }

    try {
      const res = await authFetch('/api/chat/stream', {
        method: 'POST',
        signal: controller.signal,
        body: JSON.stringify({
          conversationId: activeConversationId,
          message: text,
          history: baseHistory.map((m) => ({ role: m.role, content: m.content })),
          model: selectedModel,
          mode: selectedMode,
          systemInstruction:
            settings.language && settings.language !== 'en'
              ? `${settings.systemInstruction}\nRespond primarily in language code: ${settings.language}.`.trim()
              : settings.systemInstruction,
          attachments,
          location,
          saveHistory: settings.saveHistory,
        }),
      });

      if (!res.ok || !res.body) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || `Request failed (${res.status})`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let accumulatedText = '';
      let accumulatedThinking = '';
      let finalCitations: CitationItem[] = [];

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split('\n\n');
        buffer = chunks.pop() || '';

        for (const chunk of chunks) {
          const line = chunk.trim();
          if (!line.startsWith('data:')) continue;
          const jsonStr = line.slice(5).trim();
          if (!jsonStr) continue;
          let evt: Record<string, unknown>;
          try {
            evt = JSON.parse(jsonStr);
          } catch {
            continue;
          }

          if (evt.type === 'conversation' && evt.conversation) {
            const conv = evt.conversation as ConversationItem;
            setActiveConversationId(conv.id);
            setActiveConversationTitle(conv.title);
            setConversations((prev) => [conv, ...prev.filter((c) => c.id !== conv.id)]);
          } else if (evt.type === 'delta' && typeof evt.text === 'string') {
            accumulatedText += evt.text;
            setMessages((prev) =>
              prev.map((m) => (m.id === asstId ? { ...m, content: accumulatedText } : m)),
            );
          } else if (evt.type === 'thinking' && typeof evt.text === 'string') {
            accumulatedThinking += evt.text;
            setStreamingThinking(accumulatedThinking);
            setMessages((prev) =>
              prev.map((m) => (m.id === asstId ? { ...m, thinking: accumulatedThinking } : m)),
            );
          } else if (evt.type === 'done') {
            if (Array.isArray(evt.citations)) {
              finalCitations = evt.citations as CitationItem[];
            }
            const usedModel = typeof evt.model === 'string' ? evt.model : undefined;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === asstId
                  ? {
                      ...m,
                      ...(finalCitations.length > 0 ? { citations: finalCitations } : {}),
                      ...(usedModel ? { model: usedModel } : {}),
                    }
                  : m,
              ),
            );
            if (typeof evt.conversationId === 'number') {
              setActiveConversationId(evt.conversationId);
              if (isAuthenticated) void loadUserWorkspace();
            }
          } else if (evt.type === 'error') {
            const errMsg = String(evt.error || 'AI generation failed.');
            setMessages((prev) =>
              prev.map((m) =>
                m.id === asstId
                  ? { ...m, content: `Unable to complete this request.\n\n**Reason:** ${errMsg}` }
                  : m,
              ),
            );
            notify(errMsg, 'error');
          }
        }
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        notify('Generation stopped.', 'info');
      } else {
        const msg = err instanceof Error ? err.message : 'Unable to reach AI backend.';
        setMessages((prev) =>
          prev.map((m) =>
            m.id === asstId ? { ...m, content: `Unable to complete this request: ${msg}` } : m,
          ),
        );
        notify(msg, 'error');
      }
    } finally {
      setIsStreaming(false);
      setStreamingThinking('');
      abortRef.current = null;
    }
  };

  const handleRegenerate = () => {
    const lastUserIdx = [...messages].map((m) => m.role).lastIndexOf('user');
    if (lastUserIdx < 0) return;
    const lastUser = messages[lastUserIdx];
    void handleSendMessage(lastUser.content, [], lastUserIdx);
  };

  const handleToggleSave = async () => {
    if (!activeConversationId) return;
    const next = !activeIsSaved;
    setActiveIsSaved(next);
    await handleToggleSaveById(activeConversationId, next);
  };

  const handleToggleSaveById = async (id: number, isSaved: boolean) => {
    try {
      const res = await authFetch(`/api/conversations/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isSaved }),
      });
      if (!res.ok) throw new Error('Failed to update saved state.');
      setConversations((prev) => prev.map((c) => (c.id === id ? { ...c, isSaved } : c)));
      if (activeConversationId === id) setActiveIsSaved(isSaved);
    } catch {
      notify('Could not update bookmark.', 'error');
    }
  };

  const handleDeleteConversation = (id: number) => {
    setConfirmState({
      title: 'Delete conversation?',
      description: 'This conversation and all of its messages will be permanently removed.',
      confirmLabel: 'Delete',
      destructive: true,
      action: async () => {
        const res = await authFetch(`/api/conversations/${id}`, { method: 'DELETE' });
        if (!res.ok) throw new Error('Failed to delete conversation.');
        setConversations((prev) => prev.filter((c) => c.id !== id));
        if (activeConversationId === id) handleNewChat();
        notify('Conversation deleted.', 'success');
      },
    });
  };

  const handleCreateFolder = async (name: string) => {
    try {
      const res = await authFetch('/api/folders', {
        method: 'POST',
        body: JSON.stringify({ name }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not create folder.');
      setFolders((prev) => [json.folder, ...prev]);
      notify(`Created folder "${name}".`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Folder creation failed.', 'error');
    }
  };

  const handleDeleteFolder = (id: number) => {
    setConfirmState({
      title: 'Delete folder?',
      description: 'Conversations inside this folder will be kept in your Recent list.',
      confirmLabel: 'Delete Folder',
      destructive: true,
      action: async () => {
        const res = await authFetch(`/api/folders/${id}`, { method: 'DELETE' });
        if (!res.ok) throw new Error('Failed to delete folder.');
        setFolders((prev) => prev.filter((f) => f.id !== id));
        notify('Folder deleted.', 'success');
      },
    });
  };

  const ensureWorkspaceToken = (): string | null => {
    const token = getWorkspaceAccessToken();
    if (!token) {
      setAuthNotice(
        'Please sign in with Google again so Aetheris has permission to create Google Docs and Slides.',
      );
      setAuthModalOpen(true);
      return null;
    }
    return token;
  };

  const handleExportDoc = (title: string, content: string) => {
    const token = ensureWorkspaceToken();
    if (!token) return;
    setConfirmState({
      title: 'Create a new Google Doc?',
      description: `This will create "${title || 'Aetheris AI Conversation'}" in your Google Docs account with the full conversation content.`,
      confirmLabel: 'Create Google Doc',
      action: async () => {
        const res = await fetch('/api/workspace/export-doc', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ title: title || 'Aetheris AI Conversation', content }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Google Docs export failed.');
        notify(`Created Google Doc: "${data.title}".`, 'success');
      },
    });
  };

  const handleExportSlides = (title: string, msgsOrText: ChatMessage[] | string) => {
    const token = ensureWorkspaceToken();
    if (!token) return;
    const slides =
      typeof msgsOrText === 'string'
        ? buildSlidesFromMessages(title, [{ role: 'assistant', content: msgsOrText }])
        : buildSlidesFromMessages(title, msgsOrText);

    setConfirmState({
      title: 'Create a new Google Slides deck?',
      description: `This will create "${title || 'Aetheris AI Presentation'}" (${slides.length} slides) in your Google Slides account.`,
      confirmLabel: 'Create Slide Deck',
      action: async () => {
        const res = await fetch('/api/workspace/export-slides', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ title: title || 'Aetheris AI Presentation', slides }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Google Slides export failed.');
        notify(`Created Google Slides deck: "${data.title}".`, 'success');
      },
    });
  };

  const handleSaveSettings = async (next: UserSettingsData) => {
    setSettings(next);
    setSelectedModel(next.defaultModel);
    setSelectedMode(next.defaultMode);
    if (isAuthenticated) {
      try {
        const res = await authFetch('/api/settings', {
          method: 'PUT',
          body: JSON.stringify(next),
        });
        if (!res.ok) throw new Error('Failed to save settings.');
        notify('Settings saved.', 'success');
      } catch {
        notify('Could not save settings to cloud.', 'error');
      }
    } else {
      notify('Preferences updated locally.', 'success');
    }
  };

  const handleUpdateDisplayName = async (displayName: string) => {
    const res = await authFetch('/api/me', {
      method: 'PATCH',
      body: JSON.stringify({ displayName }),
    });
    if (res.ok) {
      const json = await res.json();
      if (json.user) setUser(json.user);
    }
  };

  const handleClearAllHistory = () => {
    setConfirmState({
      title: 'Delete all conversations?',
      description: 'This permanently erases all saved conversations and messages from your account.',
      confirmLabel: 'Delete All',
      destructive: true,
      action: async () => {
        const res = await authFetch('/api/conversations/all', { method: 'DELETE' });
        if (!res.ok) throw new Error('Failed to clear history.');
        setConversations([]);
        handleNewChat();
        notify('All conversation history cleared.', 'success');
      },
    });
  };

  const runConfirm = async () => {
    if (!confirmState) return;
    setConfirmBusy(true);
    try {
      await confirmState.action();
      setConfirmState(null);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Action failed.', 'error');
    } finally {
      setConfirmBusy(false);
    }
  };

  const chatModels = models.filter(
    (m) => m.enabled && (CHAT_MODEL_IDS as readonly string[]).includes(m.modelId),
  );
  const activeModelObj = models.find((m) => m.modelId === selectedModel);

  return (
    <MotionConfig reducedMotion="user">
      <div className="flex h-screen w-screen overflow-hidden bg-[#EBF1FA] text-[#0B1B3B] dark:bg-[#040712] dark:text-[#EEF3FF]">
        <Sidebar
          collapsed={sidebarCollapsed}
          mobileOpen={mobileMenuOpen}
          activeView={activeView}
          conversations={conversations}
          folders={folders}
          activeConversationId={activeConversationId}
          user={user}
          isAuthenticated={isAuthenticated}
          onToggleCollapse={() => setSidebarCollapsed((v) => !v)}
          onCloseMobile={() => setMobileMenuOpen(false)}
          onSelectView={setActiveView}
          onNewChat={handleNewChat}
          onSelectConversation={(id) => void handleSelectConversation(id)}
          onToggleSaveConversation={(id, saved) => void handleToggleSaveById(id, saved)}
          onDeleteConversation={handleDeleteConversation}
          onCreateFolder={handleCreateFolder}
          onDeleteFolder={handleDeleteFolder}
          onOpenSemanticSearch={() => setSemanticOpen(true)}
          onOpenAuth={() => {
            setAuthNotice(null);
            setAuthModalOpen(true);
          }}
          onLogout={() => void handleLogout()}
        />

        <div className="relative flex min-w-0 flex-1 flex-col aetheris-stage-aurora lg:my-2.5 lg:mr-2.5 lg:rounded-[28px] lg:border lg:border-[#0B1B3B]/10 lg:shadow-[0_20px_56px_rgba(11,27,59,0.08)] lg:overflow-hidden lg:dark:border-white/[0.08] lg:dark:shadow-[0_28px_80px_rgba(0,0,0,0.55)]">
          {/* Floating minimal stage top bar */}
          <header className="relative z-10 flex h-14 shrink-0 items-center justify-between gap-3 px-4 md:px-6 lg:h-16">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Open navigation menu"
                className="flex h-9 w-9 items-center justify-center rounded-full border border-[#0B1B3B]/10 bg-white/75 text-[#0B1B3B] backdrop-blur-md transition-colors hover:bg-white lg:hidden dark:border-white/12 dark:bg-white/[0.06] dark:text-slate-200 dark:hover:bg-white/[0.1]"
              >
                <Menu className="h-4.5 w-4.5" />
              </button>
              {sidebarCollapsed && (
                <button
                  type="button"
                  onClick={() => setSidebarCollapsed(false)}
                  aria-label="Expand sidebar"
                  className="hidden h-9 w-9 items-center justify-center rounded-full border border-[#0B1B3B]/10 bg-white/75 text-[#4A5D80] backdrop-blur-md hover:bg-white hover:text-[#0B1B3B] lg:inline-flex dark:border-white/12 dark:bg-white/[0.06] dark:text-slate-300 dark:hover:bg-white/[0.12] dark:hover:text-white"
                >
                  <PanelLeftOpen className="h-4 w-4" />
                </button>
              )}

              {activeView === 'chat' ? (
                <div className="relative inline-flex items-center">
                  <label htmlFor="header-model-select" className="sr-only">
                    Active AI model
                  </label>
                  <select
                    id="header-model-select"
                    value={selectedModel}
                    onChange={(e) => setSelectedModel(e.target.value)}
                    className="h-9 max-w-[260px] appearance-none truncate rounded-full border border-[#0B1B3B]/10 bg-white/80 pl-3.5 pr-8 font-display text-[13px] font-semibold text-[#0B1B3B] backdrop-blur-md transition-colors hover:bg-white focus:border-[#2563EB] focus:outline-none dark:border-white/12 dark:bg-white/[0.07] dark:text-white dark:hover:bg-white/[0.11]"
                  >
                    {(chatModels.length > 0 ? chatModels : models).map((m) => (
                      <option
                        key={m.modelId}
                        value={m.modelId}
                        className="bg-white text-[#0B1B3B] dark:bg-[#0D1528] dark:text-white"
                      >
                        {m.displayName}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2.5 h-3.5 w-3.5 text-[#4A5D80] dark:text-slate-300" />
                </div>
              ) : (
                <div className="flex items-center gap-2 min-w-0">
                  <div className="lg:hidden">
                    <AetherisLogo size={22} showText={false} />
                  </div>
                  <span className="truncate font-display text-sm font-semibold text-[#0B1B3B] dark:text-white">
                    {activeView === 'settings' ? 'Settings' : 'Admin Dashboard'}
                  </span>
                </div>
              )}
              <span className="sr-only">{activeModelObj?.displayName || 'Aetheris Helium'}</span>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <PWAInstallButton variant="header" />
              <button
                type="button"
                onClick={() => setSemanticOpen(true)}
                aria-label="Semantic search"
                title="Semantic Search (Ctrl+K)"
                className="hidden h-9 w-9 items-center justify-center rounded-full border border-[#0B1B3B]/10 bg-white/75 text-[#4A5D80] backdrop-blur-md transition-colors hover:bg-white hover:text-[#0B1B3B] sm:inline-flex dark:border-white/12 dark:bg-white/[0.06] dark:text-slate-300 dark:hover:bg-white/[0.12] dark:hover:text-white"
              >
                <Search className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() =>
                  void handleSaveSettings({
                    ...settings,
                    theme: settings.theme === 'dark' ? 'light' : 'dark',
                  })
                }
                aria-label={settings.theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#0B1B3B]/10 bg-white/75 text-[#4A5D80] backdrop-blur-md transition-colors hover:bg-white hover:text-[#0B1B3B] dark:border-white/12 dark:bg-white/[0.06] dark:text-slate-200 dark:hover:bg-white/[0.12] dark:hover:text-white"
              >
                {settings.theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={handleNewChat}
                aria-label="New Chat"
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[#2563EB]/20 bg-[#2563EB]/10 px-3.5 text-xs font-semibold text-[#1D4ED8] backdrop-blur-md transition-all hover:bg-[#2563EB]/18 whitespace-nowrap shrink-0 dark:border-blue-400/25 dark:bg-blue-500/18 dark:text-blue-200 dark:hover:bg-blue-500/28"
              >
                <Plus className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">New Chat</span>
              </button>
            </div>
          </header>

          {/* Main Content Viewport with smooth view transition */}
          <main className="min-h-0 flex-1 overflow-hidden pb-[78px] lg:pb-0">
            <AnimatePresence mode="wait">
              <motion.div
                key={activeView}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                className="h-full w-full"
              >
                {activeView === 'chat' && (
                  <ChatView
                    messages={messages}
                    conversationTitle={activeConversationTitle}
                    isSaved={activeIsSaved}
                    hasActiveConversation={activeConversationId !== null}
                    selectedModel={selectedModel}
                    selectedMode={selectedMode}
                    models={models}
                    isStreaming={isStreaming}
                    streamingThinking={streamingThinking}
                    onSelectModel={setSelectedModel}
                    onSelectMode={setSelectedMode}
                    onSendMessage={(text, atts, editIdx) => void handleSendMessage(text, atts, editIdx)}
                    onStopStreaming={() => abortRef.current?.abort()}
                    onRegenerate={handleRegenerate}
                    onToggleSave={() => void handleToggleSave()}
                    onExportDoc={handleExportDoc}
                    onExportSlides={handleExportSlides}
                    onNotify={notify}
                  />
                )}

                {activeView === 'settings' && (
                  <SettingsView
                    user={user}
                    isAuthenticated={isAuthenticated}
                    settings={settings}
                    models={models}
                    onSaveSettings={handleSaveSettings}
                    onUpdateDisplayName={handleUpdateDisplayName}
                    onClearAllHistory={handleClearAllHistory}
                    onOpenAuth={() => {
                      setAuthNotice(null);
                      setAuthModalOpen(true);
                    }}
                    onLogout={() => void handleLogout()}
                  />
                )}

                {activeView === 'admin' && (
                  <AdminDashboard
                    onNotify={notify}
                    onModelsUpdated={() => void loadModels()}
                  />
                )}
              </motion.div>
            </AnimatePresence>
          </main>

          {/* iOS-style floating frosted bottom navigation bar (mobile only) */}
          <nav
            aria-label="Mobile navigation"
            className="aetheris-mobile-dock fixed bottom-3 left-1/2 z-30 flex -translate-x-1/2 items-center gap-1 rounded-full p-1.5 lg:hidden"
          >
            {(
              [
                { id: 'chat', label: 'Chat', icon: <MessageSquare className="h-4 w-4 shrink-0" /> },
                { id: 'settings', label: 'Settings', icon: <Settings className="h-4 w-4 shrink-0" /> },
              ] as Array<{ id: AppView; label: string; icon: React.ReactNode }>
            ).map((item) => {
              const isActive = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveView(item.id)}
                  aria-label={item.label}
                  className={`relative inline-flex h-10 items-center justify-center gap-1.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'px-4 text-white'
                      : 'w-10 text-[#4A5D80] hover:bg-[#EAF1FC] hover:text-[#0B1B3B] dark:text-slate-300 dark:hover:bg-white/[0.08] dark:hover:text-white'
                  }`}
                >
                  {isActive && (
                    <motion.span
                      layoutId="mobile-dock-pill"
                      transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                      className="absolute inset-0 rounded-full bg-gradient-to-r from-[#2563EB] to-[#4F46E5] shadow-[0_6px_18px_rgba(37,99,235,0.4)]"
                    />
                  )}
                  <span className="relative z-10 inline-flex items-center gap-1.5">
                    {item.icon}
                    {isActive && <span>{item.label}</span>}
                  </span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Modals & Toasts */}
        <SemanticSearchModal
          open={semanticOpen}
          isAuthenticated={isAuthenticated}
          onClose={() => setSemanticOpen(false)}
          onSelectConversation={(id) => void handleSelectConversation(id)}
          onRequestSignIn={() => {
            setSemanticOpen(false);
            setAuthModalOpen(true);
          }}
        />

        <AuthModal
          open={authModalOpen}
          onClose={() => setAuthModalOpen(false)}
          onGoogleSignIn={handleGoogleSignIn}
          onEmailSignIn={handleEmailSignIn}
          onEmailSignUp={handleEmailSignUp}
          loading={authLoading}
          notice={authNotice}
        />

        <ConfirmDialog
          open={Boolean(confirmState)}
          title={confirmState?.title || ''}
          description={confirmState?.description || ''}
          confirmLabel={confirmState?.confirmLabel}
          destructive={confirmState?.destructive}
          loading={confirmBusy}
          onConfirm={() => void runConfirm()}
          onCancel={() => setConfirmState(null)}
        />

        <ToastHost
          toasts={toasts}
          onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
        />
        <OfflineIndicator />
      </div>
    </MotionConfig>
  );
}
