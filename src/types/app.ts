import type { ImageDesignPayload } from '../utils/imageEditor';

export interface CitationItem {
  url: string;
  title?: string;
  type?: 'web' | 'map' | 'doc';
  reviewSnippets?: unknown[];
}

export interface AttachmentItem {
  id?: string;
  name: string;
  mimeType: string;
  size: number;
  kind: 'image' | 'file' | 'audio';
  dataBase64?: string;
  extractedText?: string;
}

export interface ChatMessage {
  id: number | string;
  conversationId?: number | null;
  role: 'user' | 'assistant' | 'system';
  content: string;
  thinking?: string | null;
  model?: string | null;
  mode?: string | null;
  citations?: CitationItem[] | null;
  attachments?: AttachmentItem[] | null;
  mediaUrl?: string | null;
  mediaType?: 'image' | 'audio' | null;
  imageDesign?: ImageDesignPayload | null;
  promptTokens?: number;
  completionTokens?: number;
  createdAt?: string;
}

export interface FolderItem {
  id: number;
  name: string;
  color: string;
  createdAt?: string;
}

export interface ConversationItem {
  id: number;
  folderId: number | null;
  title: string;
  model: string;
  mode: string;
  isSaved: boolean;
  previousInteractionId?: string | null;
  systemPrompt?: string | null;
  createdAt: string;
  updatedAt: string;
  messageCount?: number;
}

export interface ModelConfigItem {
  id?: number;
  modelId: string;
  displayName: string;
  description: string;
  tier: 'standard' | 'fast' | 'paid' | string;
  enabled: boolean;
  dailyLimit: number;
  supportsThinking: boolean;
  supportsVision: boolean;
  supportsSearch: boolean;
  supportsMaps: boolean;
}

export interface UserSettingsData {
  theme: 'light' | 'dark';
  language: string;
  defaultModel: string;
  defaultMode: ChatMode;
  systemInstruction: string;
  saveHistory: boolean;
  streamingEnabled: boolean;
}

export interface AppUser {
  id: number;
  uid: string;
  email: string;
  displayName: string;
  photoUrl: string;
  role: 'user' | 'admin' | string;
  isActive: boolean;
}

export type ChatMode =
  | 'chat'
  | 'reasoning'
  | 'coding'
  | 'study'
  | 'search'
  | 'maps'
  | 'image'
  | 'research';

export const CHAT_MODEL_IDS = [
  'gemini-helium',
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-4-argon',
  'gemini-4-carbon',
] as const;

export const RESEARCH_AGENT_IDS = [
  'deep-research-preview-04-2026',
  'deep-research-max-preview-04-2026',
] as const;

export type AppView =
  | 'chat'
  | 'settings'
  | 'admin';

export interface ToastItem {
  id: string;
  message: string;
  type: 'info' | 'success' | 'error';
}
