import { and, desc, eq, gt, ilike, inArray, isNotNull, ne, sql } from 'drizzle-orm';
import { db, withDbRetry } from '../db/index.ts';
import {
  conversations,
  folders,
  messages,
  modelConfigs,
  paymentOrders,
  paymentSettings,
  uploadedFiles,
  usageLogs,
  userSessions,
  userSettings,
  userSubscriptions,
  users,
  type AttachmentItem,
  type CitationItem,
} from '../db/schema.ts';
import {
  DEFAULT_MODEL_CONFIGS,
  RETIRED_MODEL_IDS,
  RETIRED_MODEL_SET,
  SUBSCRIPTION_PLANS,
  type SubscriptionPlan,
} from './gemini.ts';

export function sanitizeUser<T extends { passwordHash?: string | null }>(user: T) {
  const { passwordHash: _passwordHash, ...safe } = user;
  void _passwordHash;
  return safe;
}

const OWNER_ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'rajohit733127@gmail.com').toLowerCase();

// In-memory TTL cache for public model configs so /api/models serves instantaneously
let modelCache: { rows: typeof DEFAULT_MODEL_CONFIGS | Array<typeof modelConfigs.$inferSelect>; expiresAt: number } | null = null;
const MODEL_CACHE_TTL_MS = 30_000;

function invalidateModelCache() {
  modelCache = null;
}

function wrapDbError(label: string, error: unknown): never {
  console.error(`DB error [${label}]:`, error);
  throw new Error('We ran into a temporary database issue. Please retry in a moment.', { cause: error });
}

export async function getOrCreateUser(params: {
  uid: string;
  email: string;
  displayName?: string;
  photoUrl?: string;
}) {
  try {
    return await withDbRetry(async () => {
      const email = (params.email || '').toLowerCase();
      const isOwner = email === OWNER_ADMIN_EMAIL;
      const rows = await db
        .insert(users)
        .values({
          uid: params.uid,
          email: params.email || '',
          displayName: params.displayName || '',
          photoUrl: params.photoUrl || '',
          role: isOwner ? 'admin' : 'user',
          lastSeenAt: new Date(),
        })
        .onConflictDoUpdate({
          target: users.uid,
          set: {
            email: params.email || '',
            displayName: params.displayName || undefined,
            photoUrl: params.photoUrl || undefined,
            lastSeenAt: new Date(),
          },
        })
        .returning();

      const user = rows[0];
      await db
        .insert(userSettings)
        .values({ userId: user.id, defaultModel: 'gemini-3.5-flash-lite' })
        .onConflictDoNothing({ target: userSettings.userId });

      return sanitizeUser(user);
    }, 'getOrCreateUser');
  } catch (error) {
    wrapDbError('getOrCreateUser', error);
  }
}

export async function findUserByEmailRaw(email: string) {
  try {
    const normalized = email.trim().toLowerCase();
    return await withDbRetry(async () => {
      const rows = await db
        .select()
        .from(users)
        .where(eq(users.email, normalized))
        .limit(1);
      return rows[0] ?? null;
    }, 'findUserByEmailRaw');
  } catch (error) {
    wrapDbError('findUserByEmailRaw', error);
  }
}

export async function createEmailUser(params: {
  email: string;
  displayName: string;
  passwordHash: string;
}) {
  try {
    const normalizedEmail = params.email.trim().toLowerCase();
    return await withDbRetry(async () => {
      return await db.transaction(async (tx) => {
        const rows = await tx
          .insert(users)
          .values({
            uid: `email:${normalizedEmail}`,
            email: normalizedEmail,
            displayName: params.displayName.trim().slice(0, 80),
            photoUrl: '',
            role: 'user',
            authProvider: 'email',
            passwordHash: params.passwordHash,
            isActive: true,
            lastSeenAt: new Date(),
          })
          .returning();
        const created = rows[0];
        await tx
          .insert(userSettings)
          .values({ userId: created.id, theme: 'dark', defaultModel: 'gemini-3.5-flash-lite' })
          .onConflictDoNothing({ target: userSettings.userId });
        return sanitizeUser(created);
      });
    }, 'createEmailUser');
  } catch (error) {
    wrapDbError('createEmailUser', error);
  }
}

export async function updateUserPasswordHash(userId: number, passwordHash: string) {
  try {
    await withDbRetry(
      () => db.update(users).set({ passwordHash }).where(eq(users.id, userId)),
      'updateUserPasswordHash',
    );
  } catch (error) {
    wrapDbError('updateUserPasswordHash', error);
  }
}

export async function createUserSession(userId: number, tokenHash: string, expiresAt: Date) {
  try {
    await withDbRetry(
      () =>
        db.insert(userSessions).values({
          userId,
          tokenHash,
          expiresAt,
        }),
      'createUserSession',
    );
  } catch (error) {
    wrapDbError('createUserSession', error);
  }
}

export async function getUserBySessionTokenHash(tokenHash: string) {
  try {
    return await withDbRetry(async () => {
      const rows = await db
        .select({
          user: users,
          sessionId: userSessions.id,
          expiresAt: userSessions.expiresAt,
        })
        .from(userSessions)
        .innerJoin(users, eq(userSessions.userId, users.id))
        .where(and(eq(userSessions.tokenHash, tokenHash), gt(userSessions.expiresAt, new Date())))
        .limit(1);
      const row = rows[0];
      if (!row || !row.user.isActive) return null;
      return sanitizeUser(row.user);
    }, 'getUserBySessionTokenHash');
  } catch (error) {
    console.error('getUserBySessionTokenHash error:', error);
    return null;
  }
}

export async function deleteUserSession(tokenHash: string) {
  try {
    await withDbRetry(
      () => db.delete(userSessions).where(eq(userSessions.tokenHash, tokenHash)),
      'deleteUserSession',
    );
  } catch (error) {
    console.error('deleteUserSession error (non-fatal):', error);
  }
}

export async function updateUserDisplayName(userId: number, displayName: string) {
  try {
    return await withDbRetry(async () => {
      const rows = await db
        .update(users)
        .set({ displayName: displayName.trim().slice(0, 80) })
        .where(eq(users.id, userId))
        .returning();
      return rows[0] ? sanitizeUser(rows[0]) : null;
    }, 'updateUserDisplayName');
  } catch (error) {
    wrapDbError('updateUserDisplayName', error);
  }
}

export async function getUserSettings(userId: number) {
  try {
    return await withDbRetry(async () => {
      const rows = await db
        .select()
        .from(userSettings)
        .where(eq(userSettings.userId, userId))
        .limit(1);
      const row = rows[0];
      if (!row) {
        return {
          theme: 'dark',
          language: 'en',
          defaultModel: 'gemini-3.5-flash-lite',
          defaultMode: 'chat',
          systemInstruction: '',
          saveHistory: true,
          streamingEnabled: true,
        };
      }
      return RETIRED_MODEL_SET.has(row.defaultModel)
        ? { ...row, defaultModel: 'gemini-3.5-flash-lite' }
        : row;
    }, 'getUserSettings');
  } catch (error) {
    wrapDbError('getUserSettings', error);
  }
}

export async function upsertUserSettings(
  userId: number,
  input: {
    theme?: string;
    language?: string;
    defaultModel?: string;
    defaultMode?: string;
    systemInstruction?: string;
    saveHistory?: boolean;
    streamingEnabled?: boolean;
  },
) {
  try {
    return await withDbRetry(async () => {
      const theme = input.theme === 'light' ? 'light' : 'dark';
      const rows = await db
        .insert(userSettings)
        .values({
          userId,
          theme,
          language: (input.language || 'en').slice(0, 12),
          defaultModel: (input.defaultModel || 'gemini-3.5-flash-lite').slice(0, 64),
          defaultMode: (input.defaultMode || 'chat').slice(0, 24),
          systemInstruction: (input.systemInstruction || '').slice(0, 2000),
          saveHistory: input.saveHistory ?? true,
          streamingEnabled: input.streamingEnabled ?? true,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: userSettings.userId,
          set: {
            theme,
            language: (input.language || 'en').slice(0, 12),
            defaultModel: (input.defaultModel || 'gemini-3.5-flash-lite').slice(0, 64),
            defaultMode: (input.defaultMode || 'chat').slice(0, 24),
            systemInstruction: (input.systemInstruction || '').slice(0, 2000),
            saveHistory: input.saveHistory ?? true,
            streamingEnabled: input.streamingEnabled ?? true,
            updatedAt: new Date(),
          },
        })
        .returning();
      return rows[0];
    }, 'upsertUserSettings');
  } catch (error) {
    wrapDbError('upsertUserSettings', error);
  }
}

export async function listModelConfigs() {
  if (modelCache && Date.now() < modelCache.expiresAt) {
    return modelCache.rows;
  }
  try {
    const rows = await withDbRetry(
      () => db.select().from(modelConfigs).orderBy(modelConfigs.id),
      'listModelConfigs',
    );
    const dbById = new Map(rows.map((r) => [r.modelId, r]));
    const defaultIds = new Set(DEFAULT_MODEL_CONFIGS.map((m) => m.modelId));
    // Return active catalog models overlaid with DB overrides (excludes retired helium/hydrogen/neon/carbon)
    const merged = DEFAULT_MODEL_CONFIGS.map((def, idx) => {
      const existing = dbById.get(def.modelId);
      if (existing) {
        return {
          ...existing,
          displayName: def.displayName,
          description: def.description,
          tier: def.tier,
          requiredPlan: def.requiredPlan,
          enabled: def.enabled,
          dailyLimit: Math.max(existing.dailyLimit ?? 0, def.dailyLimit),
          supportsThinking: existing.supportsThinking || def.supportsThinking,
          supportsMaps: existing.supportsMaps || def.supportsMaps,
        };
      }
      return {
        id: -(idx + 1),
        ...def,
        updatedAt: new Date(),
      };
    });
    void defaultIds;
    modelCache = { rows: merged, expiresAt: Date.now() + MODEL_CACHE_TTL_MS };
    return merged;
  } catch (error) {
    console.error('listModelConfigs fallback:', error);
    return DEFAULT_MODEL_CONFIGS;
  }
}

export async function updateModelConfig(
  modelId: string,
  patch: { enabled?: boolean; dailyLimit?: number; displayName?: string; description?: string },
) {
  try {
    const updateData: Record<string, unknown> = { updatedAt: new Date() };
    if (typeof patch.enabled === 'boolean') updateData.enabled = patch.enabled;
    if (typeof patch.dailyLimit === 'number' && patch.dailyLimit >= 0) {
      updateData.dailyLimit = Math.min(100000, Math.floor(patch.dailyLimit));
    }
    if (typeof patch.displayName === 'string' && patch.displayName.trim()) {
      updateData.displayName = patch.displayName.trim().slice(0, 80);
    }
    if (typeof patch.description === 'string') {
      updateData.description = patch.description.trim().slice(0, 240);
    }
    const updated = await withDbRetry(async () => {
      const rows = await db
        .update(modelConfigs)
        .set(updateData)
        .where(eq(modelConfigs.modelId, modelId))
        .returning();
      return rows[0] ?? null;
    }, 'updateModelConfig');
    invalidateModelCache();
    return updated;
  } catch (error) {
    wrapDbError('updateModelConfig', error);
  }
}

export async function listFolders(userId: number) {
  try {
    return await withDbRetry(
      () =>
        db
          .select()
          .from(folders)
          .where(eq(folders.userId, userId))
          .orderBy(desc(folders.createdAt)),
      'listFolders',
    );
  } catch (error) {
    wrapDbError('listFolders', error);
  }
}

export async function createFolder(userId: number, name: string, color = '#1D4ED8') {
  try {
    return await withDbRetry(async () => {
      const rows = await db
        .insert(folders)
        .values({ userId, name: name.trim().slice(0, 50), color: color.slice(0, 20) })
        .returning();
      return rows[0];
    }, 'createFolder');
  } catch (error) {
    wrapDbError('createFolder', error);
  }
}

export async function deleteFolder(userId: number, folderId: number) {
  try {
    return await withDbRetry(async () => {
      const rows = await db
        .delete(folders)
        .where(and(eq(folders.id, folderId), eq(folders.userId, userId)))
        .returning();
      return rows[0] ?? null;
    }, 'deleteFolder');
  } catch (error) {
    wrapDbError('deleteFolder', error);
  }
}

export async function listConversations(userId: number) {
  try {
    return await withDbRetry(
      () =>
        db
          .select({
            id: conversations.id,
            folderId: conversations.folderId,
            title: conversations.title,
            model: conversations.model,
            mode: conversations.mode,
            isSaved: conversations.isSaved,
            previousInteractionId: conversations.previousInteractionId,
            systemPrompt: conversations.systemPrompt,
            createdAt: conversations.createdAt,
            updatedAt: conversations.updatedAt,
            messageCount: conversations.messageCount,
          })
          .from(conversations)
          .where(eq(conversations.userId, userId))
          .orderBy(desc(conversations.updatedAt))
          .limit(100),
      'listConversations',
    );
  } catch (error) {
    wrapDbError('listConversations', error);
  }
}

export async function createConversation(
  userId: number,
  data: { title?: string; model?: string; mode?: string; folderId?: number | null; systemPrompt?: string },
) {
  try {
    return await withDbRetry(async () => {
      const rows = await db
        .insert(conversations)
        .values({
          userId,
          folderId: data.folderId ?? null,
          title: (data.title || 'New Conversation').slice(0, 120),
          model: (data.model || 'gemini-3.5-flash-lite').slice(0, 64),
          mode: (data.mode || 'chat').slice(0, 24),
          systemPrompt: (data.systemPrompt || '').slice(0, 2000),
          messageCount: 0,
        })
        .returning();
      return rows[0];
    }, 'createConversation');
  } catch (error) {
    wrapDbError('createConversation', error);
  }
}

export async function getConversationWithMessages(userId: number, conversationId: number) {
  try {
    return await withDbRetry(async () => {
      const convRows = await db
        .select()
        .from(conversations)
        .where(and(eq(conversations.id, conversationId), eq(conversations.userId, userId)))
        .limit(1);
      const conv = convRows[0];
      if (!conv) return null;
      const msgs = await db
        .select({
          id: messages.id,
          conversationId: messages.conversationId,
          role: messages.role,
          content: messages.content,
          thinking: messages.thinking,
          model: messages.model,
          mode: messages.mode,
          citations: messages.citations,
          attachments: messages.attachments,
          mediaUrl: messages.mediaUrl,
          mediaType: messages.mediaType,
          promptTokens: messages.promptTokens,
          completionTokens: messages.completionTokens,
          createdAt: messages.createdAt,
        })
        .from(messages)
        .where(eq(messages.conversationId, conversationId))
        .orderBy(messages.createdAt, messages.id);
      return { conversation: conv, messages: msgs };
    }, 'getConversationWithMessages');
  } catch (error) {
    wrapDbError('getConversationWithMessages', error);
  }
}

export async function updateConversation(
  userId: number,
  conversationId: number,
  patch: {
    title?: string;
    model?: string;
    mode?: string;
    isSaved?: boolean;
    folderId?: number | null;
    previousInteractionId?: string | null;
  },
) {
  try {
    const updateData: Record<string, unknown> = { updatedAt: new Date() };
    if (typeof patch.title === 'string') updateData.title = patch.title.trim().slice(0, 120);
    if (typeof patch.model === 'string') updateData.model = patch.model.slice(0, 64);
    if (typeof patch.mode === 'string') updateData.mode = patch.mode.slice(0, 24);
    if (typeof patch.isSaved === 'boolean') updateData.isSaved = patch.isSaved;
    if (patch.folderId === null || typeof patch.folderId === 'number') {
      updateData.folderId = patch.folderId;
    }
    if (patch.previousInteractionId === null || typeof patch.previousInteractionId === 'string') {
      updateData.previousInteractionId = patch.previousInteractionId;
    }
    return await withDbRetry(async () => {
      const rows = await db
        .update(conversations)
        .set(updateData)
        .where(and(eq(conversations.id, conversationId), eq(conversations.userId, userId)))
        .returning();
      return rows[0] ?? null;
    }, 'updateConversation');
  } catch (error) {
    wrapDbError('updateConversation', error);
  }
}

export async function deleteConversation(userId: number, conversationId: number) {
  try {
    return await withDbRetry(async () => {
      const rows = await db
        .delete(conversations)
        .where(and(eq(conversations.id, conversationId), eq(conversations.userId, userId)))
        .returning();
      return rows[0] ?? null;
    }, 'deleteConversation');
  } catch (error) {
    wrapDbError('deleteConversation', error);
  }
}

export async function deleteAllConversations(userId: number) {
  try {
    await withDbRetry(
      () => db.delete(conversations).where(eq(conversations.userId, userId)),
      'deleteAllConversations',
    );
  } catch (error) {
    wrapDbError('deleteAllConversations', error);
  }
}

export async function saveMessage(params: {
  conversationId: number;
  role: 'user' | 'assistant' | 'system';
  content: string;
  thinking?: string | null;
  model?: string | null;
  mode?: string | null;
  citations?: CitationItem[] | null;
  attachments?: AttachmentItem[] | null;
  mediaUrl?: string | null;
  mediaType?: 'image' | 'audio' | null;
  embedding?: number[] | null;
  promptTokens?: number;
  completionTokens?: number;
}) {
  try {
    return await withDbRetry(async () => {
      return await db.transaction(async (tx) => {
        const rows = await tx
          .insert(messages)
          .values({
            conversationId: params.conversationId,
            role: params.role,
            content: params.content,
            thinking: params.thinking ?? null,
            model: params.model ?? null,
            mode: params.mode ?? null,
            citations: params.citations ?? null,
            attachments: params.attachments ?? null,
            mediaUrl: params.mediaUrl ?? null,
            mediaType: params.mediaType ?? null,
            embedding: params.embedding ?? null,
            promptTokens: params.promptTokens ?? 0,
            completionTokens: params.completionTokens ?? 0,
          })
          .returning();
        await tx
          .update(conversations)
          .set({
            updatedAt: new Date(),
            messageCount: sql`${conversations.messageCount} + 1`,
          })
          .where(eq(conversations.id, params.conversationId));
        return rows[0];
      });
    }, 'saveMessage');
  } catch (error) {
    wrapDbError('saveMessage', error);
  }
}

export async function recordUploadedFile(params: {
  userId: number;
  conversationId?: number | null;
  name: string;
  mimeType: string;
  sizeBytes: number;
  extractedText?: string | null;
}) {
  try {
    return await withDbRetry(async () => {
      const rows = await db
        .insert(uploadedFiles)
        .values({
          userId: params.userId,
          conversationId: params.conversationId ?? null,
          name: params.name.slice(0, 180),
          mimeType: params.mimeType.slice(0, 120),
          sizeBytes: params.sizeBytes,
          extractedText: params.extractedText ? params.extractedText.slice(0, 20000) : null,
        })
        .returning();
      return rows[0];
    }, 'recordUploadedFile');
  } catch (error) {
    wrapDbError('recordUploadedFile', error);
  }
}

export async function listUserFiles(userId: number) {
  try {
    return await withDbRetry(
      () =>
        db
          .select({
            id: uploadedFiles.id,
            conversationId: uploadedFiles.conversationId,
            name: uploadedFiles.name,
            mimeType: uploadedFiles.mimeType,
            sizeBytes: uploadedFiles.sizeBytes,
            createdAt: uploadedFiles.createdAt,
          })
          .from(uploadedFiles)
          .where(eq(uploadedFiles.userId, userId))
          .orderBy(desc(uploadedFiles.createdAt))
          .limit(50),
      'listUserFiles',
    );
  } catch (error) {
    wrapDbError('listUserFiles', error);
  }
}

export async function logUsage(params: {
  userId?: number | null;
  conversationId?: number | null;
  model: string;
  mode: string;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
  status: 'ok' | 'error';
  errorMessage?: string | null;
}) {
  try {
    await db.insert(usageLogs).values({
      userId: params.userId ?? null,
      conversationId: params.conversationId ?? null,
      model: params.model.slice(0, 64),
      mode: params.mode.slice(0, 32),
      promptTokens: params.promptTokens,
      completionTokens: params.completionTokens,
      latencyMs: params.latencyMs,
      status: params.status,
      errorMessage: params.errorMessage ? params.errorMessage.slice(0, 500) : null,
    });
  } catch (error) {
    console.error('logUsage failed (non-fatal):', error);
  }
}

export async function getMessagesForSemanticSearch(userId: number) {
  try {
    return await withDbRetry(
      () =>
        db
          .select({
            id: messages.id,
            conversationId: messages.conversationId,
            conversationTitle: conversations.title,
            role: messages.role,
            content: messages.content,
            embedding: messages.embedding,
            createdAt: messages.createdAt,
          })
          .from(messages)
          .innerJoin(conversations, eq(messages.conversationId, conversations.id))
          .where(and(eq(conversations.userId, userId), isNotNull(messages.content)))
          .orderBy(desc(messages.createdAt))
          .limit(120),
      'getMessagesForSemanticSearch',
    );
  } catch (error) {
    wrapDbError('getMessagesForSemanticSearch', error);
  }
}

export async function searchMessagesKeyword(userId: number, query: string) {
  try {
    const clean = query.trim();
    if (!clean) return [];
    const pattern = `%${clean.replace(/[%_\\]/g, '\\$&')}%`;
    return await withDbRetry(
      () =>
        db
          .select({
            id: messages.id,
            conversationId: messages.conversationId,
            conversationTitle: conversations.title,
            role: messages.role,
            content: messages.content,
            createdAt: messages.createdAt,
          })
          .from(messages)
          .innerJoin(conversations, eq(messages.conversationId, conversations.id))
          .where(and(eq(conversations.userId, userId), ilike(messages.content, pattern)))
          .orderBy(desc(messages.createdAt))
          .limit(12),
      'searchMessagesKeyword',
    );
  } catch (error) {
    console.error('searchMessagesKeyword fallback:', error);
    return [];
  }
}

export async function updateMessageEmbedding(messageId: number, embedding: number[]) {
  try {
    await db.update(messages).set({ embedding }).where(eq(messages.id, messageId));
  } catch (error) {
    console.error('updateMessageEmbedding failed:', error);
  }
}

export async function clearErrorLogs(scope: 'retired' | 'all' = 'retired') {
  try {
    return await withDbRetry(async () => {
      if (scope === 'all') {
        const deleted = await db
          .delete(usageLogs)
          .where(eq(usageLogs.status, 'error'))
          .returning({ id: usageLogs.id });
        return deleted.length;
      }
      const deleted = await db
        .delete(usageLogs)
        .where(
          and(
            eq(usageLogs.status, 'error'),
            inArray(usageLogs.model, [...RETIRED_MODEL_IDS]),
          ),
        )
        .returning({ id: usageLogs.id });
      return deleted.length;
    }, 'clearErrorLogs');
  } catch (error) {
    wrapDbError('clearErrorLogs', error);
  }
}

export async function getAdminOverview() {
  try {
    return await withDbRetry(async () => {
      const retiredSqlList = sql.join(
        RETIRED_MODEL_IDS.map((m) => sql`${m}`),
        sql`, `,
      );
      const totalsResult = await db.execute<{
        totalUsers: number;
        activeUsers: number;
        totalConversations: number;
        totalMessages: number;
        totalPromptTokens: number;
        totalCompletionTokens: number;
        totalRequests: number;
        errorRequests: number;
        recentRequests72h: number;
        recentErrors72h: number;
        activeRequests: number;
        activeErrorRequests: number;
        plusSubscribers: number;
        proSubscribers: number;
        totalRevenueInr: number;
        pendingPayments: number;
      }>(sql`
        SELECT
          (SELECT count(*)::int FROM users) AS "totalUsers",
          (SELECT count(*)::int FROM users WHERE is_active = true) AS "activeUsers",
          (SELECT count(*)::int FROM conversations) AS "totalConversations",
          (SELECT count(*)::int FROM messages) AS "totalMessages",
          COALESCE((SELECT sum(prompt_tokens)::int FROM usage_logs), 0) AS "totalPromptTokens",
          COALESCE((SELECT sum(completion_tokens)::int FROM usage_logs), 0) AS "totalCompletionTokens",
          (SELECT count(*)::int FROM usage_logs) AS "totalRequests",
          (SELECT count(*)::int FROM usage_logs WHERE status = 'error') AS "errorRequests",
          (SELECT count(*)::int FROM usage_logs WHERE created_at >= NOW() - INTERVAL '72 hours' AND model NOT IN (${retiredSqlList})) AS "recentRequests72h",
          (SELECT count(*)::int FROM usage_logs WHERE status = 'error' AND created_at >= NOW() - INTERVAL '72 hours' AND model NOT IN (${retiredSqlList})) AS "recentErrors72h",
          (SELECT count(*)::int FROM usage_logs WHERE model NOT IN (${retiredSqlList})) AS "activeRequests",
          (SELECT count(*)::int FROM usage_logs WHERE status = 'error' AND model NOT IN (${retiredSqlList})) AS "activeErrorRequests",
          (SELECT count(*)::int FROM user_subscriptions WHERE plan = 'plus' AND status = 'active' AND (current_period_end IS NULL OR current_period_end > NOW())) AS "plusSubscribers",
          (SELECT count(*)::int FROM user_subscriptions WHERE plan = 'pro' AND status = 'active' AND (current_period_end IS NULL OR current_period_end > NOW())) AS "proSubscribers",
          COALESCE((SELECT sum(amount_inr)::int FROM payment_orders WHERE status = 'paid'), 0) AS "totalRevenueInr",
          (SELECT count(*)::int FROM payment_orders WHERE status = 'pending_verification') AS "pendingPayments"
      `);

      const [modelBreakdown, recentErrorsRaw, userList, configs] = await Promise.all([
        db
          .select({
            model: usageLogs.model,
            requests: sql<number>`count(*)::int`,
            errors: sql<number>`count(*) FILTER (WHERE ${usageLogs.status} = 'error')::int`,
            tokens: sql<number>`COALESCE(sum(prompt_tokens + completion_tokens)::int, 0)`,
            avgLatencyMs: sql<number>`COALESCE(round(avg(latency_ms))::int, 0)`,
          })
          .from(usageLogs)
          .groupBy(usageLogs.model)
          .orderBy(desc(sql`count(*)`)),
        db
          .select({
            id: usageLogs.id,
            model: usageLogs.model,
            mode: usageLogs.mode,
            errorMessage: usageLogs.errorMessage,
            latencyMs: usageLogs.latencyMs,
            createdAt: usageLogs.createdAt,
          })
          .from(usageLogs)
          .where(eq(usageLogs.status, 'error'))
          .orderBy(desc(usageLogs.createdAt))
          .limit(20),
        db
          .select({
            id: users.id,
            uid: users.uid,
            email: users.email,
            displayName: users.displayName,
            role: users.role,
            isActive: users.isActive,
            createdAt: users.createdAt,
            lastSeenAt: users.lastSeenAt,
            conversationCount: sql<number>`(SELECT count(*)::int FROM conversations c WHERE c.user_id = ${users.id})`,
          })
          .from(users)
          .orderBy(desc(users.lastSeenAt))
          .limit(100),
        listModelConfigs(),
      ]);

      const cutoff72h = Date.now() - 72 * 60 * 60 * 1000;
      const recentErrors = recentErrorsRaw.map((e) => ({
        ...e,
        isLegacy:
          RETIRED_MODEL_SET.has(e.model) ||
          new Date(e.createdAt).getTime() < cutoff72h,
      }));

      const totals = totalsResult.rows[0];
      const stats = totals ?? {
        totalUsers: 0,
        activeUsers: 0,
        totalConversations: 0,
        totalMessages: 0,
        totalPromptTokens: 0,
        totalCompletionTokens: 0,
        totalRequests: 0,
        errorRequests: 0,
        recentRequests72h: 0,
        recentErrors72h: 0,
        activeRequests: 0,
        activeErrorRequests: 0,
      };
      const archivedErrorRequests = Math.max(0, stats.errorRequests - stats.recentErrors72h);

      return {
        stats: {
          ...stats,
          archivedErrorRequests,
        },
        modelBreakdown: modelBreakdown.filter((m) => !RETIRED_MODEL_SET.has(m.model)),
        recentErrors,
        users: userList,
        modelConfigs: configs,
      };
    }, 'getAdminOverview');
  } catch (error) {
    wrapDbError('getAdminOverview', error);
  }
}

export async function adminUpdateUser(
  targetUserId: number,
  patch: { isActive?: boolean; role?: string },
) {
  try {
    const updateData: Record<string, unknown> = {};
    if (typeof patch.isActive === 'boolean') updateData.isActive = patch.isActive;
    if (patch.role === 'user' || patch.role === 'admin') updateData.role = patch.role;
    if (Object.keys(updateData).length === 0) return null;
    return await withDbRetry(async () => {
      const rows = await db
        .update(users)
        .set(updateData)
        .where(eq(users.id, targetUserId))
        .returning();
      return rows[0] ? sanitizeUser(rows[0]) : null;
    }, 'adminUpdateUser');
  } catch (error) {
    wrapDbError('adminUpdateUser', error);
  }
}

export async function getUserSubscription(userId: number) {
  try {
    return await withDbRetry(async () => {
      const rows = await db
        .select()
        .from(userSubscriptions)
        .where(eq(userSubscriptions.userId, userId))
        .limit(1);
      const row = rows[0];
      if (!row) {
        return {
          plan: 'free' as SubscriptionPlan,
          status: 'active' as const,
          amountInr: 0,
          currentPeriodStart: null,
          currentPeriodEnd: null,
          paymentMethod: null,
        };
      }
      if (
        row.plan !== 'free' &&
        row.status === 'active' &&
        row.currentPeriodEnd &&
        row.currentPeriodEnd.getTime() < Date.now()
      ) {
        await db
          .update(userSubscriptions)
          .set({ plan: 'free', status: 'expired', amountInr: 0, updatedAt: new Date() })
          .where(eq(userSubscriptions.userId, userId));
        return {
          plan: 'free' as SubscriptionPlan,
          status: 'expired' as const,
          amountInr: 0,
          currentPeriodStart: row.currentPeriodStart,
          currentPeriodEnd: row.currentPeriodEnd,
          paymentMethod: row.paymentMethod,
        };
      }
      const normalizedPlan: SubscriptionPlan =
        row.status === 'active' && (row.plan === 'plus' || row.plan === 'pro')
          ? row.plan
          : 'free';
      return {
        plan: normalizedPlan,
        status: row.status as 'active' | 'cancelled' | 'expired',
        amountInr: normalizedPlan === 'free' ? 0 : row.amountInr,
        currentPeriodStart: row.currentPeriodStart,
        currentPeriodEnd: row.currentPeriodEnd,
        paymentMethod: row.paymentMethod,
      };
    }, 'getUserSubscription');
  } catch (error) {
    console.error('getUserSubscription fallback:', error);
    return {
      plan: 'free' as SubscriptionPlan,
      status: 'active' as const,
      amountInr: 0,
      currentPeriodStart: null,
      currentPeriodEnd: null,
      paymentMethod: null,
    };
  }
}

export async function createPaymentOrderRecord(params: {
  orderCode: string;
  userId: number;
  plan: 'plus' | 'pro';
  paymentMethod: string;
  gateway: 'juspay' | 'razorpay' | 'upi_manual' | 'sandbox';
  gatewayOrderId?: string | null;
  verificationHash: string;
  metadata?: Record<string, unknown>;
}) {
  try {
    const serverAmount = SUBSCRIPTION_PLANS[params.plan].priceInr;
    return await withDbRetry(async () => {
      const rows = await db
        .insert(paymentOrders)
        .values({
          orderCode: params.orderCode,
          userId: params.userId,
          plan: params.plan,
          amountInr: serverAmount,
          currency: 'INR',
          paymentMethod: params.paymentMethod.slice(0, 32),
          gateway: params.gateway,
          gatewayOrderId: params.gatewayOrderId ?? null,
          verificationHash: params.verificationHash,
          status: 'created',
          metadata: params.metadata ?? null,
        })
        .returning({
          id: paymentOrders.id,
          orderCode: paymentOrders.orderCode,
          plan: paymentOrders.plan,
          amountInr: paymentOrders.amountInr,
          currency: paymentOrders.currency,
          paymentMethod: paymentOrders.paymentMethod,
          gateway: paymentOrders.gateway,
          gatewayOrderId: paymentOrders.gatewayOrderId,
          status: paymentOrders.status,
          createdAt: paymentOrders.createdAt,
        });
      return rows[0];
    }, 'createPaymentOrderRecord');
  } catch (error) {
    wrapDbError('createPaymentOrderRecord', error);
  }
}

export async function getPaymentOrderForUser(userId: number, orderCode: string) {
  try {
    return await withDbRetry(async () => {
      const rows = await db
        .select()
        .from(paymentOrders)
        .where(and(eq(paymentOrders.userId, userId), eq(paymentOrders.orderCode, orderCode)))
        .limit(1);
      return rows[0] ?? null;
    }, 'getPaymentOrderForUser');
  } catch (error) {
    wrapDbError('getPaymentOrderForUser', error);
  }
}

export async function markOrderPaidAndActivateSubscription(params: {
  orderId: number;
  userId: number;
  plan: 'plus' | 'pro';
  paymentMethod: string;
  paymentReference: string;
  gatewayPaymentId?: string | null;
  receiptNumber: string;
}) {
  try {
    const serverAmount = SUBSCRIPTION_PLANS[params.plan].priceInr;
    const now = new Date();
    const periodEnd = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    return await withDbRetry(async () => {
      return await db.transaction(async (tx) => {
        const orderRows = await tx
          .update(paymentOrders)
          .set({
            status: 'paid',
            paymentMethod: params.paymentMethod.slice(0, 32),
            paymentReference: params.paymentReference.slice(0, 120),
            gatewayPaymentId: params.gatewayPaymentId ?? null,
            receiptNumber: params.receiptNumber,
            paidAt: now,
          })
          .where(and(eq(paymentOrders.id, params.orderId), eq(paymentOrders.userId, params.userId)))
          .returning({
            id: paymentOrders.id,
            orderCode: paymentOrders.orderCode,
            plan: paymentOrders.plan,
            amountInr: paymentOrders.amountInr,
            currency: paymentOrders.currency,
            paymentMethod: paymentOrders.paymentMethod,
            paymentReference: paymentOrders.paymentReference,
            gateway: paymentOrders.gateway,
            receiptNumber: paymentOrders.receiptNumber,
            status: paymentOrders.status,
            createdAt: paymentOrders.createdAt,
            paidAt: paymentOrders.paidAt,
          });

        const subRows = await tx
          .insert(userSubscriptions)
          .values({
            userId: params.userId,
            plan: params.plan,
            status: 'active',
            amountInr: serverAmount,
            currentPeriodStart: now,
            currentPeriodEnd: periodEnd,
            paymentMethod: params.paymentMethod.slice(0, 32),
            lastOrderId: params.orderId,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: userSubscriptions.userId,
            set: {
              plan: params.plan,
              status: 'active',
              amountInr: serverAmount,
              currentPeriodStart: now,
              currentPeriodEnd: periodEnd,
              paymentMethod: params.paymentMethod.slice(0, 32),
              lastOrderId: params.orderId,
              updatedAt: now,
            },
          })
          .returning();

        return {
          order: orderRows[0],
          subscription: {
            plan: subRows[0].plan as SubscriptionPlan,
            status: subRows[0].status as 'active',
            amountInr: subRows[0].amountInr,
            currentPeriodStart: subRows[0].currentPeriodStart,
            currentPeriodEnd: subRows[0].currentPeriodEnd,
            paymentMethod: subRows[0].paymentMethod,
          },
        };
      });
    }, 'markOrderPaidAndActivateSubscription');
  } catch (error) {
    wrapDbError('markOrderPaidAndActivateSubscription', error);
  }
}

export async function cancelUserSubscription(userId: number) {
  try {
    return await withDbRetry(async () => {
      const now = new Date();
      await db
        .insert(userSubscriptions)
        .values({
          userId,
          plan: 'free',
          status: 'cancelled',
          amountInr: 0,
          currentPeriodStart: now,
          currentPeriodEnd: null,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: userSubscriptions.userId,
          set: {
            plan: 'free',
            status: 'cancelled',
            amountInr: 0,
            currentPeriodEnd: null,
            updatedAt: now,
          },
        });
      return {
        plan: 'free' as SubscriptionPlan,
        status: 'cancelled' as const,
        amountInr: 0,
        currentPeriodStart: now,
        currentPeriodEnd: null,
        paymentMethod: null,
      };
    }, 'cancelUserSubscription');
  } catch (error) {
    wrapDbError('cancelUserSubscription', error);
  }
}

export async function listUserPaymentOrders(userId: number) {
  try {
    return await withDbRetry(
      () =>
        db
          .select({
            id: paymentOrders.id,
            orderCode: paymentOrders.orderCode,
            plan: paymentOrders.plan,
            amountInr: paymentOrders.amountInr,
            currency: paymentOrders.currency,
            paymentMethod: paymentOrders.paymentMethod,
            paymentReference: paymentOrders.paymentReference,
            gateway: paymentOrders.gateway,
            receiptNumber: paymentOrders.receiptNumber,
            status: paymentOrders.status,
            utrNumber: paymentOrders.utrNumber,
            hasProof: sql<boolean>`(${paymentOrders.proofImageData} IS NOT NULL AND length(${paymentOrders.proofImageData}) > 0)`,
            submittedAt: paymentOrders.submittedAt,
            reviewedBy: paymentOrders.reviewedBy,
            reviewedAt: paymentOrders.reviewedAt,
            reviewNotes: paymentOrders.reviewNotes,
            createdAt: paymentOrders.createdAt,
            paidAt: paymentOrders.paidAt,
          })
          .from(paymentOrders)
          .where(eq(paymentOrders.userId, userId))
          .orderBy(desc(paymentOrders.createdAt))
          .limit(30),
      'listUserPaymentOrders',
    );
  } catch (error) {
    console.error('listUserPaymentOrders fallback:', error);
    return [];
  }
}

export async function getUpiPaymentSettings() {
  try {
    return await withDbRetry(async () => {
      const rows = await db
        .select()
        .from(paymentSettings)
        .where(eq(paymentSettings.key, 'default'))
        .limit(1);
      const row = rows[0];
      if (!row) {
        return {
          upiId: '',
          payeeName: 'Aurai AI',
          merchantQrDataUrl: null as string | null,
          instructions: '',
          configured: false,
          updatedBy: null as string | null,
          updatedAt: null as Date | null,
        };
      }
      return {
        upiId: row.upiId,
        payeeName: !row.payeeName || row.payeeName === 'Aetheris AI' ? 'Aurai AI' : row.payeeName,
        merchantQrDataUrl: row.merchantQrDataUrl ?? null,
        instructions: row.instructions || '',
        configured: Boolean(row.upiId.trim() || row.merchantQrDataUrl),
        updatedBy: row.updatedBy ?? null,
        updatedAt: row.updatedAt,
      };
    }, 'getUpiPaymentSettings');
  } catch (error) {
    console.error('getUpiPaymentSettings fallback:', error);
    return {
      upiId: '',
      payeeName: 'Aurai AI',
      merchantQrDataUrl: null as string | null,
      instructions: '',
      configured: false,
      updatedBy: null as string | null,
      updatedAt: null as Date | null,
    };
  }
}

export async function upsertUpiPaymentSettings(params: {
  upiId: string;
  payeeName: string;
  merchantQrDataUrl?: string | null;
  instructions?: string;
  updatedBy: string;
}) {
  try {
    const now = new Date();
    return await withDbRetry(async () => {
      const rows = await db
        .insert(paymentSettings)
        .values({
          key: 'default',
          upiId: params.upiId,
          payeeName: params.payeeName,
          merchantQrDataUrl: params.merchantQrDataUrl ?? null,
          instructions: params.instructions ?? '',
          updatedBy: params.updatedBy,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: paymentSettings.key,
          set: {
            upiId: params.upiId,
            payeeName: params.payeeName,
            merchantQrDataUrl: params.merchantQrDataUrl ?? null,
            instructions: params.instructions ?? '',
            updatedBy: params.updatedBy,
            updatedAt: now,
          },
        })
        .returning();
      const row = rows[0];
      return {
        upiId: row.upiId,
        payeeName: row.payeeName,
        merchantQrDataUrl: row.merchantQrDataUrl ?? null,
        instructions: row.instructions,
        configured: Boolean(row.upiId.trim() || row.merchantQrDataUrl),
        updatedBy: row.updatedBy ?? null,
        updatedAt: row.updatedAt,
      };
    }, 'upsertUpiPaymentSettings');
  } catch (error) {
    wrapDbError('upsertUpiPaymentSettings', error);
  }
}

export async function submitUpiPaymentProof(params: {
  orderId: number;
  userId: number;
  utrNumber: string;
  payerUpiId?: string;
  proofImageData: string;
}) {
  try {
    const now = new Date();
    return await withDbRetry(async () => {
      return await db.transaction(async (tx) => {
        const duplicate = await tx
          .select({ id: paymentOrders.id, orderCode: paymentOrders.orderCode })
          .from(paymentOrders)
          .where(
            and(
              eq(paymentOrders.utrNumber, params.utrNumber),
              ne(paymentOrders.id, params.orderId),
              inArray(paymentOrders.status, ['pending_verification', 'paid']),
            ),
          )
          .limit(1);

        if (duplicate.length > 0) {
          const err = new Error(
            'This 12-digit UTR number has already been submitted for another order. Please check your transaction receipt.',
          ) as Error & { statusCode?: number };
          err.statusCode = 409;
          throw err;
        }

        const refText = params.payerUpiId
          ? `UPI · UTR ${params.utrNumber} (${params.payerUpiId})`
          : `UPI · UTR ${params.utrNumber}`;

        const rows = await tx
          .update(paymentOrders)
          .set({
            status: 'pending_verification',
            paymentMethod: 'upi',
            gateway: 'upi_manual',
            paymentReference: refText.slice(0, 120),
            utrNumber: params.utrNumber,
            proofImageData: params.proofImageData,
            submittedAt: now,
            reviewNotes: null,
          })
          .where(and(eq(paymentOrders.id, params.orderId), eq(paymentOrders.userId, params.userId)))
          .returning({
            id: paymentOrders.id,
            orderCode: paymentOrders.orderCode,
            plan: paymentOrders.plan,
            amountInr: paymentOrders.amountInr,
            currency: paymentOrders.currency,
            paymentMethod: paymentOrders.paymentMethod,
            paymentReference: paymentOrders.paymentReference,
            gateway: paymentOrders.gateway,
            receiptNumber: paymentOrders.receiptNumber,
            status: paymentOrders.status,
            utrNumber: paymentOrders.utrNumber,
            submittedAt: paymentOrders.submittedAt,
            reviewedBy: paymentOrders.reviewedBy,
            reviewedAt: paymentOrders.reviewedAt,
            reviewNotes: paymentOrders.reviewNotes,
            createdAt: paymentOrders.createdAt,
            paidAt: paymentOrders.paidAt,
          });

        if (!rows[0]) return null;
        return { ...rows[0], hasProof: true };
      });
    }, 'submitUpiPaymentProof');
  } catch (error) {
    if (error && typeof error === 'object' && 'statusCode' in error) {
      throw error;
    }
    wrapDbError('submitUpiPaymentProof', error);
  }
}

export async function listAdminPaymentOrders(statusFilter?: string, search?: string) {
  try {
    return await withDbRetry(async () => {
      const conditions = [];
      if (
        statusFilter &&
        ['pending_verification', 'paid', 'rejected', 'created'].includes(statusFilter)
      ) {
        conditions.push(eq(paymentOrders.status, statusFilter));
      } else if (!statusFilter || statusFilter === 'all') {
        // Return all submitted/completed/rejected plus recent orders
      }
      const trimmedSearch = (search || '').trim();
      if (trimmedSearch) {
        const pattern = `%${trimmedSearch}%`;
        conditions.push(
          sql`(${paymentOrders.orderCode} ILIKE ${pattern} OR COALESCE(${paymentOrders.utrNumber}, '') ILIKE ${pattern} OR ${users.email} ILIKE ${pattern} OR COALESCE(${users.displayName}, '') ILIKE ${pattern})`,
        );
      }

      const rows = await db
        .select({
          id: paymentOrders.id,
          orderCode: paymentOrders.orderCode,
          userId: paymentOrders.userId,
          userEmail: users.email,
          userName: users.displayName,
          plan: paymentOrders.plan,
          amountInr: paymentOrders.amountInr,
          currency: paymentOrders.currency,
          paymentMethod: paymentOrders.paymentMethod,
          paymentReference: paymentOrders.paymentReference,
          gateway: paymentOrders.gateway,
          receiptNumber: paymentOrders.receiptNumber,
          status: paymentOrders.status,
          utrNumber: paymentOrders.utrNumber,
          proofImageData: paymentOrders.proofImageData,
          submittedAt: paymentOrders.submittedAt,
          reviewedBy: paymentOrders.reviewedBy,
          reviewedAt: paymentOrders.reviewedAt,
          reviewNotes: paymentOrders.reviewNotes,
          createdAt: paymentOrders.createdAt,
          paidAt: paymentOrders.paidAt,
        })
        .from(paymentOrders)
        .innerJoin(users, eq(paymentOrders.userId, users.id))
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(
          sql`CASE WHEN ${paymentOrders.status} = 'pending_verification' THEN 0 WHEN ${paymentOrders.status} = 'paid' THEN 1 WHEN ${paymentOrders.status} = 'rejected' THEN 2 ELSE 3 END`,
          desc(sql`COALESCE(${paymentOrders.submittedAt}, ${paymentOrders.createdAt})`),
        )
        .limit(100);

      return rows.map((r) => ({
        ...r,
        hasProof: Boolean(r.proofImageData),
      }));
    }, 'listAdminPaymentOrders');
  } catch (error) {
    wrapDbError('listAdminPaymentOrders', error);
  }
}

export async function reviewAdminPaymentOrder(params: {
  orderId: number;
  decision: 'approve' | 'reject';
  reviewerEmail: string;
  reviewNotes?: string;
  receiptNumber?: string;
}) {
  try {
    const now = new Date();
    const periodEnd = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    return await withDbRetry(async () => {
      return await db.transaction(async (tx) => {
        const existingRows = await tx
          .select()
          .from(paymentOrders)
          .where(eq(paymentOrders.id, params.orderId))
          .limit(1);
        const existing = existingRows[0];
        if (!existing) return null;

        if (existing.status === 'paid' && params.decision === 'approve') {
          return { order: existing, alreadyProcessed: true };
        }

        if (params.decision === 'reject') {
          const updated = await tx
            .update(paymentOrders)
            .set({
              status: 'rejected',
              reviewedBy: params.reviewerEmail,
              reviewedAt: now,
              reviewNotes: (params.reviewNotes || 'Payment could not be verified. Please double-check your UTR and screenshot.').slice(0, 280),
            })
            .where(eq(paymentOrders.id, params.orderId))
            .returning();
          return { order: updated[0], alreadyProcessed: false };
        }

        // Approve & atomically activate subscription for 30 days
        const plan = existing.plan === 'pro' ? 'pro' : 'plus';
        const serverAmount = SUBSCRIPTION_PLANS[plan].priceInr;
        const receiptNumber = existing.receiptNumber || params.receiptNumber || `RCP-AETH-${now.getTime()}`;

        const updated = await tx
          .update(paymentOrders)
          .set({
            status: 'paid',
            receiptNumber,
            reviewedBy: params.reviewerEmail,
            reviewedAt: now,
            reviewNotes: params.reviewNotes ? params.reviewNotes.slice(0, 280) : 'Verified by Administrator',
            paidAt: existing.paidAt || now,
          })
          .where(eq(paymentOrders.id, params.orderId))
          .returning();

        await tx
          .insert(userSubscriptions)
          .values({
            userId: existing.userId,
            plan,
            status: 'active',
            amountInr: serverAmount,
            currentPeriodStart: now,
            currentPeriodEnd: periodEnd,
            paymentMethod: 'upi',
            lastOrderId: existing.id,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: userSubscriptions.userId,
            set: {
              plan,
              status: 'active',
              amountInr: serverAmount,
              currentPeriodStart: now,
              currentPeriodEnd: periodEnd,
              paymentMethod: 'upi',
              lastOrderId: existing.id,
              updatedAt: now,
            },
          });

        return { order: updated[0], alreadyProcessed: false };
      });
    }, 'reviewAdminPaymentOrder');
  } catch (error) {
    wrapDbError('reviewAdminPaymentOrder', error);
  }
}
