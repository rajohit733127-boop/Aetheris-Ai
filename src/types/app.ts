import type { ImageDesignPayload } from '../utils/imageEditor';

export type SubscriptionPlan = 'free' | 'plus' | 'pro';

export interface SubscriptionInfo {
  plan: SubscriptionPlan;
  status: 'active' | 'cancelled' | 'expired';
  amountInr: number;
  currentPeriodStart?: string | null;
  currentPeriodEnd?: string | null;
  paymentMethod?: string | null;
  gatewayMode?: 'juspay' | 'razorpay' | 'upi_manual' | 'sandbox';
}

export interface UpiPaymentConfig {
  upiId: string;
  payeeName: string;
  merchantQrDataUrl?: string | null;
  instructions?: string;
  configured: boolean;
  updatedAt?: string | null;
}

export interface PlanCardItem {
  id: SubscriptionPlan;
  name: string;
  priceInr: number;
  billingCycle: 'forever' | 'month';
  tagline: string;
  features: string[];
  models: Array<{ modelId: string; displayName: string; highlight?: string }>;
}

export type PaymentOrderStatus = 'created' | 'pending_verification' | 'paid' | 'rejected' | 'failed';

export interface PaymentOrderItem {
  id: number;
  orderCode: string;
  plan: 'plus' | 'pro';
  amountInr: number;
  currency: string;
  paymentMethod: string;
  paymentReference?: string | null;
  gateway: string;
  receiptNumber?: string | null;
  status: PaymentOrderStatus;
  utrNumber?: string | null;
  hasProof?: boolean;
  submittedAt?: string | null;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  reviewNotes?: string | null;
  createdAt: string;
  paidAt?: string | null;
}

export interface AdminPaymentOrderItem extends PaymentOrderItem {
  userId: number;
  userEmail: string;
  userName?: string | null;
  proofImageData?: string | null;
}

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
  pluginsUsed?: Array<{ id: string; name: string; sourceUrl?: string; summary?: string }> | null;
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
  requiredPlan?: SubscriptionPlan;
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
  'gemini-3.5-flash-lite',
  'gemini-3-flash-preview',
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash',
  'gemini-helium',
  'gemini-4-hydrogen',
  'gemini-4-carbon',
  'gemini-4-neon',
] as const;

export const MODEL_PLAN_MAP: Record<string, SubscriptionPlan> = {
  'gemini-3.5-flash-lite': 'free',
  'gemini-3-flash-preview': 'free',
  'gemini-3.1-flash-lite': 'free',
  'gemini-3.5-flash': 'free',
  'gemini-helium': 'plus',
  'gemini-4-hydrogen': 'plus',
  'gemini-4-carbon': 'pro',
  'gemini-4-neon': 'pro',
};

export const PLAN_RANK_MAP: Record<SubscriptionPlan, number> = {
  free: 0,
  plus: 1,
  pro: 2,
};

export function hasPlanAccess(userPlan: SubscriptionPlan, requiredPlan: SubscriptionPlan = 'free'): boolean {
  return (PLAN_RANK_MAP[userPlan] ?? 0) >= (PLAN_RANK_MAP[requiredPlan] ?? 0);
}

export const RESEARCH_AGENT_IDS = [
  'deep-research-preview-04-2026',
  'deep-research-max-preview-04-2026',
] as const;

export type AppView =
  | 'chat'
  | 'billing'
  | 'plugins'
  | 'settings'
  | 'admin';

export interface ToastItem {
  id: string;
  message: string;
  type: 'info' | 'success' | 'error';
}
