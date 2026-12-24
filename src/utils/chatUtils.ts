import type { ChatMessage, ConversationItem } from '../types/app';

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || !b.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0) return 0;
  return dot / denom;
}

export function estimateTokens(text: string): number {
  if (!text) return 0;
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return Math.max(1, Math.ceil(trimmed.length / 4));
}

export function sanitizeFilename(name: string, fallback = 'aetheris-chat'): string {
  const cleaned = name
    .toLowerCase()
    .replace(/[^a-z0-9\-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned || fallback;
}

export function buildConversationTitle(firstMessage: string): string {
  const compact = firstMessage.replace(/\s+/g, ' ').trim();
  if (!compact) return 'New Conversation';
  if (compact.length <= 54) return compact;
  return `${compact.slice(0, 51).trimEnd()}...`;
}

export function buildExportText(
  title: string,
  messages: Pick<ChatMessage, 'role' | 'content' | 'thinking' | 'model' | 'createdAt'>[],
): string {
  const lines: string[] = [
    `Aetheris AI — ${title || 'Conversation'}`,
    `Exported: ${new Date().toISOString()}`,
    `Credit: Made by Rohit Roy`,
    '='.repeat(64),
    '',
  ];

  for (const msg of messages) {
    const speaker =
      msg.role === 'user' ? 'User' : msg.role === 'assistant' ? 'Aetheris AI' : 'System';
    const meta = msg.model ? ` (${msg.model})` : '';
    lines.push(`[${speaker}${meta}]`);
    if (msg.thinking) {
      lines.push(`Reasoning Summary:\n${msg.thinking.trim()}\n`);
    }
    lines.push(msg.content.trim());
    lines.push('');
    lines.push('-'.repeat(48));
    lines.push('');
  }

  return lines.join('\n');
}

export function filterConversations(
  items: ConversationItem[],
  query: string,
  options?: { savedOnly?: boolean; folderId?: number | null },
): ConversationItem[] {
  const normalized = query.trim().toLowerCase();
  return items.filter((item) => {
    if (options?.savedOnly && !item.isSaved) return false;
    if (typeof options?.folderId === 'number' && item.folderId !== options.folderId) {
      return false;
    }
    if (!normalized) return true;
    return (
      item.title.toLowerCase().includes(normalized) ||
      item.model.toLowerCase().includes(normalized) ||
      item.mode.toLowerCase().includes(normalized)
    );
  });
}

export function formatRelativeDate(isoDate?: string): string {
  if (!isoDate) return '';
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return '';
  const diffMs = Date.now() - date.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function validateUploadFile(file: { name: string; size: number; type: string }): {
  ok: boolean;
  error?: string;
} {
  const MAX_BYTES = 10 * 1024 * 1024;
  if (file.size <= 0) return { ok: false, error: 'Selected file is empty.' };
  if (file.size > MAX_BYTES) {
    return { ok: false, error: 'File exceeds the 10 MB upload limit.' };
  }
  const lower = file.name.toLowerCase();
  const allowedExt = [
    '.txt', '.md', '.csv', '.json', '.pdf', '.doc', '.docx',
    '.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg',
    '.ts', '.tsx', '.js', '.jsx', '.py', '.html', '.css', '.sql',
  ];
  const isAllowedMime =
    file.type.startsWith('image/') ||
    file.type.startsWith('text/') ||
    file.type === 'application/pdf' ||
    file.type === 'application/json' ||
    file.type.includes('wordprocessingml');
  const hasAllowedExt = allowedExt.some((ext) => lower.endsWith(ext));
  if (!isAllowedMime && !hasAllowedExt) {
    return { ok: false, error: `Unsupported file type: ${file.name}` };
  }
  return { ok: true };
}

export function extractDocParagraphs(markdown: string): string[] {
  return markdown
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);
}

export function buildSlidesFromMessages(
  title: string,
  messages: Pick<ChatMessage, 'role' | 'content'>[],
): Array<{ heading: string; body: string }> {
  const slides: Array<{ heading: string; body: string }> = [
    {
      heading: title || 'Aetheris AI Briefing',
      body: 'Generated from Aetheris AI · Made by Rohit Roy',
    },
  ];

  const assistantTurns = messages.filter((m) => m.role === 'assistant');
  if (assistantTurns.length === 0) {
    const first = messages[0];
    if (first) {
      slides.push({
        heading: 'Summary',
        body: first.content.slice(0, 700),
      });
    }
    return slides;
  }

  for (let i = 0; i < Math.min(assistantTurns.length, 8); i++) {
    const content = assistantTurns[i].content.replace(/```[\s\S]*?```/g, '[Code snippet]');
    const firstLine = content.split('\n').find((l) => l.trim().length > 0) || `Insight ${i + 1}`;
    const heading = firstLine.replace(/^#+\s*/, '').slice(0, 72);
    const body = content.replace(/^#+\s*.*\n?/, '').trim().slice(0, 680);
    slides.push({ heading, body: body || content.slice(0, 680) });
  }

  return slides;
}
