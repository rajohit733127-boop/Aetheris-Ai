import { relations } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export interface CitationItem {
  url: string;
  title?: string;
  type?: 'web' | 'map' | 'doc';
  reviewSnippets?: unknown[];
}

export interface AttachmentItem {
  name: string;
  mimeType: string;
  size: number;
  kind: 'image' | 'file' | 'audio';
}

export const users = pgTable(
  'users',
  {
    id: serial('id').primaryKey(),
    uid: text('uid').notNull().unique(),
    email: text('email').notNull(),
    displayName: text('display_name').default(''),
    photoUrl: text('photo_url').default(''),
    role: text('role').notNull().default('user'),
    authProvider: text('auth_provider').notNull().default('google'),
    passwordHash: text('password_hash'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    lastSeenAt: timestamp('last_seen_at').defaultNow().notNull(),
  },
  (table) => [
    index('users_email_idx').on(table.email),
    index('users_last_seen_idx').on(table.lastSeenAt),
  ],
);

export const userSessions = pgTable(
  'user_sessions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('user_sessions_user_idx').on(table.userId),
    index('user_sessions_expires_idx').on(table.expiresAt),
  ],
);

export const folders = pgTable(
  'folders',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    color: text('color').notNull().default('#1D4ED8'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('folders_user_created_idx').on(table.userId, table.createdAt)],
);

export const conversations = pgTable(
  'conversations',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    folderId: integer('folder_id').references(() => folders.id, {
      onDelete: 'set null',
    }),
    title: text('title').notNull().default('New Conversation'),
    model: text('model').notNull().default('gemini-3.5-flash-lite'),
    mode: text('mode').notNull().default('chat'),
    isSaved: boolean('is_saved').notNull().default(false),
    messageCount: integer('message_count').notNull().default(0),
    previousInteractionId: text('previous_interaction_id'),
    systemPrompt: text('system_prompt').default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('conversations_user_updated_idx').on(table.userId, table.updatedAt),
    index('conversations_user_saved_idx').on(table.userId, table.isSaved, table.updatedAt),
    index('conversations_folder_idx').on(table.folderId),
  ],
);

export const messages = pgTable(
  'messages',
  {
    id: serial('id').primaryKey(),
    conversationId: integer('conversation_id')
      .references(() => conversations.id, { onDelete: 'cascade' })
      .notNull(),
    role: text('role').notNull(),
    content: text('content').notNull(),
    thinking: text('thinking'),
    model: text('model'),
    mode: text('mode'),
    citations: jsonb('citations').$type<CitationItem[]>(),
    attachments: jsonb('attachments').$type<AttachmentItem[]>(),
    mediaUrl: text('media_url'),
    mediaType: text('media_type'),
    embedding: jsonb('embedding').$type<number[]>(),
    promptTokens: integer('prompt_tokens').notNull().default(0),
    completionTokens: integer('completion_tokens').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('messages_conv_created_idx').on(table.conversationId, table.createdAt, table.id),
    index('messages_created_idx').on(table.createdAt),
  ],
);

export const uploadedFiles = pgTable(
  'uploaded_files',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    conversationId: integer('conversation_id').references(() => conversations.id, {
      onDelete: 'set null',
    }),
    name: text('name').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    extractedText: text('extracted_text'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('uploaded_files_user_created_idx').on(table.userId, table.createdAt),
    index('uploaded_files_conv_idx').on(table.conversationId),
  ],
);

export const userSettings = pgTable('user_settings', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  theme: text('theme').notNull().default('dark'),
  language: text('language').notNull().default('en'),
  defaultModel: text('default_model').notNull().default('gemini-3.5-flash-lite'),
  defaultMode: text('default_mode').notNull().default('chat'),
  systemInstruction: text('system_instruction').notNull().default(''),
  saveHistory: boolean('save_history').notNull().default(true),
  streamingEnabled: boolean('streaming_enabled').notNull().default(true),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const modelConfigs = pgTable('model_configs', {
  id: serial('id').primaryKey(),
  modelId: text('model_id').notNull().unique(),
  displayName: text('display_name').notNull(),
  description: text('description').notNull(),
  tier: text('tier').notNull().default('standard'),
  enabled: boolean('enabled').notNull().default(true),
  dailyLimit: integer('daily_limit').notNull().default(500),
  supportsThinking: boolean('supports_thinking').notNull().default(false),
  supportsVision: boolean('supports_vision').notNull().default(true),
  supportsSearch: boolean('supports_search').notNull().default(true),
  supportsMaps: boolean('supports_maps').notNull().default(true),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const usageLogs = pgTable(
  'usage_logs',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    conversationId: integer('conversation_id').references(() => conversations.id, {
      onDelete: 'set null',
    }),
    model: text('model').notNull(),
    mode: text('mode').notNull(),
    promptTokens: integer('prompt_tokens').notNull().default(0),
    completionTokens: integer('completion_tokens').notNull().default(0),
    latencyMs: integer('latency_ms').notNull().default(0),
    status: text('status').notNull().default('ok'),
    errorMessage: text('error_message'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('usage_logs_status_created_idx').on(table.status, table.createdAt),
    index('usage_logs_model_idx').on(table.model),
    index('usage_logs_user_idx').on(table.userId),
  ],
);

export const userSubscriptions = pgTable(
  'user_subscriptions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull()
      .unique(),
    plan: text('plan').notNull().default('free'),
    status: text('status').notNull().default('active'),
    amountInr: integer('amount_inr').notNull().default(0),
    currentPeriodStart: timestamp('current_period_start').defaultNow().notNull(),
    currentPeriodEnd: timestamp('current_period_end'),
    paymentMethod: text('payment_method'),
    lastOrderId: integer('last_order_id'),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('user_subscriptions_plan_idx').on(table.plan, table.status),
  ],
);

export const paymentSettings = pgTable('payment_settings', {
  id: serial('id').primaryKey(),
  key: text('key').notNull().unique().default('default'),
  upiId: text('upi_id').notNull().default(''),
  payeeName: text('payee_name').notNull().default('Aetheris AI'),
  merchantQrDataUrl: text('merchant_qr_data_url'),
  instructions: text('instructions').notNull().default(''),
  updatedBy: text('updated_by'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const paymentOrders = pgTable(
  'payment_orders',
  {
    id: serial('id').primaryKey(),
    orderCode: text('order_code').notNull().unique(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    plan: text('plan').notNull(),
    amountInr: integer('amount_inr').notNull(),
    currency: text('currency').notNull().default('INR'),
    paymentMethod: text('payment_method').notNull(),
    paymentReference: text('payment_reference'),
    gateway: text('gateway').notNull().default('upi_manual'),
    gatewayOrderId: text('gateway_order_id'),
    gatewayPaymentId: text('gateway_payment_id'),
    verificationHash: text('verification_hash'),
    receiptNumber: text('receipt_number'),
    status: text('status').notNull().default('created'),
    utrNumber: text('utr_number'),
    proofImageData: text('proof_image_data'),
    submittedAt: timestamp('submitted_at'),
    reviewedBy: text('reviewed_by'),
    reviewedAt: timestamp('reviewed_at'),
    reviewNotes: text('review_notes'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    paidAt: timestamp('paid_at'),
  },
  (table) => [
    index('payment_orders_user_created_idx').on(table.userId, table.createdAt),
    index('payment_orders_status_idx').on(table.status),
    index('payment_orders_utr_idx').on(table.utrNumber),
  ],
);

export const usersRelations = relations(users, ({ many, one }) => ({
  folders: many(folders),
  conversations: many(conversations),
  uploadedFiles: many(uploadedFiles),
  sessions: many(userSessions),
  settings: one(userSettings),
  subscription: one(userSubscriptions),
  paymentOrders: many(paymentOrders),
  usageLogs: many(usageLogs),
}));

export const foldersRelations = relations(folders, ({ one, many }) => ({
  user: one(users, { fields: [folders.userId], references: [users.id] }),
  conversations: many(conversations),
}));

export const conversationsRelations = relations(conversations, ({ one, many }) => ({
  user: one(users, { fields: [conversations.userId], references: [users.id] }),
  folder: one(folders, { fields: [conversations.folderId], references: [folders.id] }),
  messages: many(messages),
  uploadedFiles: many(uploadedFiles),
}));

export const messagesRelations = relations(messages, ({ one }) => ({
  conversation: one(conversations, {
    fields: [messages.conversationId],
    references: [conversations.id],
  }),
}));

export const userSubscriptionsRelations = relations(userSubscriptions, ({ one }) => ({
  user: one(users, { fields: [userSubscriptions.userId], references: [users.id] }),
}));

export const paymentOrdersRelations = relations(paymentOrders, ({ one }) => ({
  user: one(users, { fields: [paymentOrders.userId], references: [users.id] }),
}));
