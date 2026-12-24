import { and, desc, eq, gt, ilike, isNotNull, sql } from 'drizzle-orm';
import { db, withDbRetry } from '../db/index.ts';
import {
  conversations,
  folders,
  messages,
  modelConfigs,
  uploadedFiles,
  usageLogs,
  userSessions,
  userSettings,
  users,
  type AttachmentItem,
  type CitationItem,
} from '../db/schema.ts';
import { DEFAULT_MODEL_CONFIGS } from './gemini.ts';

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
        .values({ userId: user.id })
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
          .values({ userId: created.id, theme: 'dark' })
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
      return (
        rows[0] ?? {
          theme: 'dark',
          language: 'en',
          defaultModel: 'gemini-helium',
          defaultMode: 'chat',
          systemInstruction: '',
          saveHistory: true,
          streamingEnabled: true,
        }
      );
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
          defaultModel: (input.defaultModel || 'gemini-helium').slice(0, 64),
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
            defaultModel: (input.defaultModel || 'gemini-helium').slice(0, 64),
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
    // Always include every model in DEFAULT_MODEL_CONFIGS, overlaid with DB overrides (enabled, dailyLimit, etc.)
    const merged = DEFAULT_MODEL_CONFIGS.map((def, idx) => {
      const existing = dbById.get(def.modelId);
      if (existing) return existing;
      return {
        id: -(idx + 1),
        ...def,
        updatedAt: new Date(),
      };
    });
    // Also include any custom DB-only models if added later
    for (const row of rows) {
      if (!defaultIds.has(row.modelId)) {
        merged.push(row);
      }
    }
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
          model: (data.model || 'gemini-helium').slice(0, 64),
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

export async function getAdminOverview() {
  try {
    return await withDbRetry(async () => {
      const totalsResult = await db.execute<{
        totalUsers: number;
        activeUsers: number;
        totalConversations: number;
        totalMessages: number;
        totalPromptTokens: number;
        totalCompletionTokens: number;
        totalRequests: number;
        errorRequests: number;
      }>(sql`
        SELECT
          (SELECT count(*)::int FROM users) AS "totalUsers",
          (SELECT count(*)::int FROM users WHERE is_active = true) AS "activeUsers",
          (SELECT count(*)::int FROM conversations) AS "totalConversations",
          (SELECT count(*)::int FROM messages) AS "totalMessages",
          COALESCE((SELECT sum(prompt_tokens)::int FROM usage_logs), 0) AS "totalPromptTokens",
          COALESCE((SELECT sum(completion_tokens)::int FROM usage_logs), 0) AS "totalCompletionTokens",
          (SELECT count(*)::int FROM usage_logs) AS "totalRequests",
          (SELECT count(*)::int FROM usage_logs WHERE status = 'error') AS "errorRequests"
      `);

      const [modelBreakdown, recentErrors, userList, configs] = await Promise.all([
        db
          .select({
            model: usageLogs.model,
            requests: sql<number>`count(*)::int`,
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

      const totals = totalsResult.rows[0];
      return {
        stats: totals ?? {
          totalUsers: 0,
          activeUsers: 0,
          totalConversations: 0,
          totalMessages: 0,
          totalPromptTokens: 0,
          totalCompletionTokens: 0,
          totalRequests: 0,
          errorRequests: 0,
        },
        modelBreakdown,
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
