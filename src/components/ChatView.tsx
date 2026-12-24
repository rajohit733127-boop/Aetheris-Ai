import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowUp,
  Square,
  Paperclip,
  ImagePlus,
  Copy,
  Check,
  RotateCcw,
  Pencil,
  Bookmark,
  Download,
  ChevronDown,
  ChevronRight,
  Globe,
  MapPin,
  Brain,
  Code2,
  GraduationCap,
  MessageSquare,
  FileText,
  Presentation,
  X,
  ExternalLink,
  Loader2,
  Wand2,
  Compass,
} from 'lucide-react';
import { jsPDF } from 'jspdf';
import { MarkdownRenderer } from './MarkdownRenderer';
import { ImageDesignCard } from './ImageDesignCard';
import { AetherisOrb } from './AetherisOrb';
import {
  CHAT_MODEL_IDS,
  type AttachmentItem,
  type ChatMessage,
  type ChatMode,
  type ModelConfigItem,
} from '../types/app';
import {
  buildExportText,
  sanitizeFilename,
  validateUploadFile,
} from '../utils/chatUtils';

interface ChatViewProps {
  messages: ChatMessage[];
  conversationTitle: string;
  isSaved: boolean;
  hasActiveConversation: boolean;
  selectedModel: string;
  selectedMode: ChatMode;
  models: ModelConfigItem[];
  isStreaming: boolean;
  streamingThinking: string;
  onSelectModel: (modelId: string) => void;
  onSelectMode: (mode: ChatMode) => void;
  onSendMessage: (text: string, attachments: AttachmentItem[], editIndex?: number) => void;
  onStopStreaming: () => void;
  onRegenerate: () => void;
  onToggleSave: () => void;
  onExportDoc: (title: string, content: string) => void;
  onExportSlides: (title: string, messages: ChatMessage[]) => void;
  onNotify: (message: string, type?: 'info' | 'success' | 'error') => void;
}

const MODE_OPTIONS: Array<{ id: ChatMode; label: string; icon: React.ReactNode }> = [
  { id: 'chat', label: 'Chat', icon: <MessageSquare className="h-3.5 w-3.5" /> },
  { id: 'reasoning', label: 'Reasoning', icon: <Brain className="h-3.5 w-3.5" /> },
  { id: 'coding', label: 'Coding', icon: <Code2 className="h-3.5 w-3.5" /> },
  { id: 'study', label: 'Study', icon: <GraduationCap className="h-3.5 w-3.5" /> },
  { id: 'search', label: 'Search', icon: <Globe className="h-3.5 w-3.5" /> },
  { id: 'maps', label: 'Maps', icon: <MapPin className="h-3.5 w-3.5" /> },
  { id: 'image', label: 'Design', icon: <Wand2 className="h-3.5 w-3.5" /> },
];

const SUGGESTIONS: Array<{
  title: string;
  quote: string;
  prompt: string;
  mode: ChatMode;
  icon: React.ReactNode;
}> = [
  {
    title: 'Explain & Debug Code',
    quote: '"Write a strictly typed React hook for debounced search with cancellation..."',
    prompt:
      'Write a clean, strictly typed React hook for debounced API search with AbortController cancellation, loading state, and error handling.',
    mode: 'coding',
    icon: <Code2 className="h-4 w-4 text-[#2563EB] dark:text-sky-300" />,
  },
  {
    title: 'Redesign an Image',
    quote: '"Create a minimalist glowing vector emblem for a space studio..."',
    prompt:
      'Create a minimalist glowing vector emblem for a next-generation space studio in sapphire blue, cyan, and soft violet.',
    mode: 'image',
    icon: <Wand2 className="h-4 w-4 text-[#6366F1] dark:text-violet-300" />,
  },
  {
    title: 'Explore Live Ideas',
    quote: '"Find top quiet coffee shops with Wi-Fi for deep work near me..."',
    prompt: 'What are the best quiet coffee shops with Wi-Fi for deep work and studying near me?',
    mode: 'maps',
    icon: <Compass className="h-4 w-4 text-[#0284C7] dark:text-cyan-300" />,
  },
];

export const ChatView: React.FC<ChatViewProps> = ({
  messages,
  conversationTitle,
  isSaved,
  hasActiveConversation,
  selectedModel,
  selectedMode,
  models,
  isStreaming,
  streamingThinking,
  onSelectModel,
  onSelectMode,
  onSendMessage,
  onStopStreaming,
  onRegenerate,
  onToggleSave,
  onExportDoc,
  onExportSlides,
  onNotify,
}) => {
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [copiedId, setCopiedId] = useState<string | number | null>(null);
  const [expandedThinking, setExpandedThinking] = useState<Record<string, boolean>>({});
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [exportOpen, setExportOpen] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const scrollEndRef = useRef<HTMLDivElement>(null);

  const chatModels = models.filter(
    (m) => m.enabled && (CHAT_MODEL_IDS as readonly string[]).includes(m.modelId),
  );
  const _selectedModel = selectedModel;
  const _onSelectModel = onSelectModel;
  void _selectedModel;
  void _onSelectModel;
  void chatModels;

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, isStreaming, streamingThinking]);

  useEffect(() => {
    if (!textareaRef.current) return;
    textareaRef.current.style.height = 'auto';
    textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 180)}px`;
  }, [input]);

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (isStreaming) return;
    const trimmed = input.trim();
    if (!trimmed && attachments.length === 0) return;
    onSendMessage(trimmed, attachments);
    setInput('');
    setAttachments([]);
    if (textareaRef.current) textareaRef.current.style.height = 'auto';
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>, forceImage = false) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    for (const file of files) {
      const check = validateUploadFile(file);
      if (!check.ok) {
        onNotify(check.error || 'Unsupported file.', 'error');
        continue;
      }
      const isImage = forceImage || file.type.startsWith('image/');
      if (isImage) {
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result || '');
          const base64 = result.includes(',') ? result.split(',')[1] : '';
          setAttachments((prev) => [
            ...prev.slice(0, 4),
            {
              id: `${Date.now()}-${Math.random()}`,
              name: file.name,
              mimeType: file.type || 'image/png',
              size: file.size,
              kind: 'image',
              dataBase64: base64,
            },
          ]);
        };
        reader.readAsDataURL(file);
      } else if (file.type === 'application/pdf') {
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result || '');
          const base64 = result.includes(',') ? result.split(',')[1] : '';
          setAttachments((prev) => [
            ...prev.slice(0, 4),
            {
              id: `${Date.now()}-${Math.random()}`,
              name: file.name,
              mimeType: 'application/pdf',
              size: file.size,
              kind: 'file',
              dataBase64: base64,
            },
          ]);
        };
        reader.readAsDataURL(file);
      } else {
        const text = await file.text();
        setAttachments((prev) => [
          ...prev.slice(0, 4),
          {
            id: `${Date.now()}-${Math.random()}`,
            name: file.name,
            mimeType: file.type || 'text/plain',
            size: file.size,
            kind: 'file',
            extractedText: text.slice(0, 20000),
          },
        ]);
      }
    }
  };

  const copyMessage = async (msg: ChatMessage) => {
    try {
      await navigator.clipboard.writeText(msg.content);
      setCopiedId(msg.id);
      window.setTimeout(() => setCopiedId(null), 1800);
      onNotify('Response copied to clipboard.', 'success');
    } catch {
      onNotify('Clipboard access denied.', 'error');
    }
  };

  const downloadTxt = () => {
    const content = buildExportText(conversationTitle, messages);
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${sanitizeFilename(conversationTitle)}.txt`;
    a.click();
    URL.revokeObjectURL(url);
    setExportOpen(false);
    onNotify('Exported conversation as TXT.', 'success');
  };

  const downloadPdf = () => {
    const doc = new jsPDF({ unit: 'pt', format: 'a4' });
    const content = buildExportText(conversationTitle, messages);
    const lines = doc.splitTextToSize(content, 515);
    let y = 48;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    for (const line of lines) {
      if (y > 780) {
        doc.addPage();
        y = 48;
      }
      doc.text(line, 40, y);
      y += 14;
    }
    doc.save(`${sanitizeFilename(conversationTitle)}.pdf`);
    setExportOpen(false);
    onNotify('Exported conversation as PDF.', 'success');
  };

  const composer = (
    <div className="w-full max-w-[880px] mx-auto">
      {/* Sleek frosted bottom composer */}
      <form
        onSubmit={handleSubmit}
        className="aetheris-composer rounded-[24px] transition-all focus-within:border-[#3B82F6]/60 focus-within:shadow-[0_18px_48px_rgba(37,99,235,0.2)]"
      >
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-2 px-4 pt-3">
            {attachments.map((att) => (
              <div
                key={att.id || att.name}
                className="inline-flex items-center gap-2 rounded-xl border border-[#0B1B3B]/10 bg-[#F4F8FD]/90 px-2.5 py-1 text-xs text-[#0B1B3B] dark:border-white/12 dark:bg-white/[0.08] dark:text-slate-100"
              >
                <span className="max-w-[160px] truncate font-medium">{att.name}</span>
                <button
                  type="button"
                  onClick={() =>
                    setAttachments((prev) => prev.filter((item) => item !== att))
                  }
                  aria-label={`Remove attachment ${att.name}`}
                  className="text-[#7B8EAD] hover:text-red-500"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        <textarea
          ref={textareaRef}
          rows={1}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Send a message or drop a file..."
          aria-label="Message input"
          className="min-h-[48px] w-full resize-none bg-transparent px-4 pt-3.5 pb-1.5 text-[15px] leading-relaxed text-[#0B1B3B] placeholder-[#6F84A6] focus:outline-none sm:min-h-[54px] sm:px-5 sm:pt-4 sm:pb-2 dark:text-white dark:placeholder-slate-400"
        />

        <div className="flex flex-nowrap items-center justify-between gap-2 px-3 pb-2.5 pt-1 sm:px-3.5 sm:pb-3">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto pr-2 [mask-image:linear-gradient(to_right,black_90%,transparent)] [scrollbar-width:none] sm:[mask-image:none] [&::-webkit-scrollbar]:hidden">
            <input
              ref={fileInputRef}
              type="file"
              accept=".txt,.md,.csv,.json,.pdf,.doc,.docx,.ts,.tsx,.js,.py,.html,.css,.sql"
              className="hidden"
              onChange={(e) => handleFileChange(e, false)}
            />
            <input
              ref={imageInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => handleFileChange(e, true)}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="Attach document"
              aria-label="Attach document"
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[#0B1B3B]/10 bg-[#F2F6FC] px-2.5 text-xs font-medium text-[#314466] transition-colors hover:bg-[#E4EEFB] hover:text-[#0B1B3B] whitespace-nowrap shrink-0 sm:px-3 dark:border-white/10 dark:bg-white/[0.06] dark:text-slate-200 dark:hover:bg-white/[0.12] dark:hover:text-white"
            >
              <Paperclip className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Files</span>
            </button>
            <button
              type="button"
              onClick={() => imageInputRef.current?.click()}
              title="Attach image"
              aria-label="Attach image"
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[#0B1B3B]/10 bg-[#F2F6FC] px-2.5 text-xs font-medium text-[#314466] transition-colors hover:bg-[#E4EEFB] hover:text-[#0B1B3B] whitespace-nowrap shrink-0 sm:px-3 dark:border-white/10 dark:bg-white/[0.06] dark:text-slate-200 dark:hover:bg-white/[0.12] dark:hover:text-white"
            >
              <ImagePlus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Images</span>
            </button>
            <div className="mx-0.5 h-4 w-px bg-[#0B1B3B]/10 dark:bg-white/10 shrink-0" aria-hidden="true" />
            {MODE_OPTIONS.filter((m) => m.id !== 'chat').map((mode) => {
              const active = selectedMode === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => onSelectMode(active ? 'chat' : mode.id)}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-all whitespace-nowrap shrink-0 ${
                    active
                      ? 'border-[#3B82F6]/50 bg-gradient-to-r from-[#2563EB] to-[#4F46E5] text-white shadow-[0_4px_14px_rgba(37,99,235,0.35)]'
                      : 'border-transparent bg-transparent text-[#4A5D80] hover:bg-[#EAF1FC] hover:text-[#0B1B3B] dark:text-slate-300 dark:hover:bg-white/[0.08] dark:hover:text-white'
                  }`}
                >
                  {mode.icon}
                  <span>{mode.label}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {isStreaming ? (
              <button
                type="button"
                onClick={onStopStreaming}
                aria-label="Stop generating"
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#0B1B3B] px-3.5 text-xs font-semibold text-white transition-colors hover:bg-red-600 dark:bg-white/15 dark:hover:bg-red-600 whitespace-nowrap shrink-0"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                Stop
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim() && attachments.length === 0}
                aria-label="Send message"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-[#2563EB] via-[#3B82F6] to-[#6366F1] text-white shadow-[0_6px_18px_rgba(37,99,235,0.4)] transition-all hover:brightness-110 disabled:opacity-40 disabled:shadow-none"
              >
                <ArrowUp className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </form>
      <p className="mt-1.5 px-2 text-center text-[10px] leading-snug text-[#647899] sm:mt-2 sm:text-[11px] dark:text-slate-400">
        <span className="hidden sm:inline">Aetheris AI can make mistakes. Verify important details. · </span>
        <span className="font-semibold text-[#1D4ED8] dark:text-sky-300">Made by Rohit Roy</span>
        <span className="text-[#4A5D80] dark:text-slate-300"> · PM Shri Jawahar Navodaya Vidyalaya, Class VIII</span>
      </p>
    </div>
  );

  if (messages.length === 0) {
    return (
      <div className="flex h-full flex-col">
        <div className="flex min-h-0 flex-1 flex-col items-center justify-start overflow-y-auto px-4 py-3 sm:justify-center md:px-8">
          <motion.div
            initial={{ opacity: 0, scale: 0.86 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
            className="mb-2.5 mt-0.5 sm:mb-6 sm:mt-0"
          >
            <AetherisOrb size={78} active={isStreaming} />
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.42, delay: 0.06, ease: [0.22, 1, 0.36, 1] }}
            className="w-full max-w-2xl text-center"
          >
            <h1 className="font-display text-[clamp(1.6rem,4vw,2.75rem)] font-bold leading-tight tracking-[-0.03em] text-[#0B1B3B] [text-wrap:balance] dark:text-white">
              What can I help you with?
            </h1>
            <p className="mx-auto mt-1.5 max-w-xl text-[13px] leading-relaxed text-[#4A5D80] [text-wrap:balance] sm:mt-2.5 sm:text-[15px] dark:text-slate-300/90">
              Reason deeply, write production code, redesign images, or explore live ideas.
            </p>
          </motion.div>

          <div className="mt-3.5 grid w-full max-w-[880px] grid-cols-1 gap-2 sm:mt-8 md:grid-cols-3 md:gap-4">
            {SUGGESTIONS.map((item, idx) => (
              <motion.button
                key={item.title}
                type="button"
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{
                  duration: 0.38,
                  delay: 0.12 + idx * 0.06,
                  ease: [0.22, 1, 0.36, 1],
                }}
                whileHover={{ y: -3 }}
                whileTap={{ scale: 0.985 }}
                onClick={() => {
                  onSelectMode(item.mode);
                  onSendMessage(item.prompt, []);
                }}
                className="aetheris-glass-card group flex flex-col items-start rounded-2xl p-3 text-left hover:border-[#3B82F6]/45 sm:p-4"
              >
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#EAF1FC] dark:bg-white/[0.08]">
                    {item.icon}
                  </span>
                  <span className="font-display text-[13.5px] font-semibold text-[#0B1B3B] group-hover:text-[#1D4ED8] dark:text-white dark:group-hover:text-sky-300">
                    {item.title}
                  </span>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-[#4A5D80] sm:mt-3 dark:text-slate-300/85">
                  {item.quote}
                </p>
              </motion.button>
            ))}
          </div>
        </div>

        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.38, delay: 0.18, ease: [0.22, 1, 0.36, 1] }}
          className="shrink-0 px-3 pb-2.5 pt-2 md:px-8 md:pb-6"
        >
          {composer}
        </motion.div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      {/* Contextual conversation utility strip */}
      <div className="flex items-center justify-between gap-4 border-b border-[#0B1B3B]/8 px-4 py-2 md:px-6 dark:border-white/[0.06]">
        <div className="min-w-0 truncate font-display text-sm font-semibold text-[#0B1B3B] dark:text-white">
          {conversationTitle || 'Active Conversation'}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {hasActiveConversation && (
            <button
              type="button"
              onClick={onToggleSave}
              aria-label={isSaved ? 'Remove from saved chats' : 'Save conversation'}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                isSaved
                  ? 'border-[#1D4ED8]/30 bg-[#EAF1FC] text-[#1D4ED8] dark:border-blue-500/40 dark:bg-[#162747] dark:text-blue-300'
                  : 'border-[#0B1B3B]/10 bg-white text-[#4A5D80] hover:text-[#0B1B3B] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              <Bookmark className="h-3.5 w-3.5" fill={isSaved ? 'currentColor' : 'none'} />
              <span className="hidden sm:inline">{isSaved ? 'Saved' : 'Save'}</span>
            </button>
          )}
          <div className="relative">
            <button
              type="button"
              onClick={() => setExportOpen((v) => !v)}
              aria-label="Export conversation"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#0B1B3B]/10 bg-white px-2.5 py-1.5 text-xs font-medium text-[#0B1B3B] transition-colors hover:bg-[#F3F7FD] whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <Download className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Export</span>
              <ChevronDown className="h-3 w-3" />
            </button>
            {exportOpen && (
              <div className="absolute right-0 z-30 mt-1.5 w-52 rounded-xl border border-[#0B1B3B]/10 bg-white p-1.5 shadow-xl dark:border-slate-700 dark:bg-[#0E1729]">
                <button
                  type="button"
                  onClick={downloadTxt}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-[#0B1B3B] hover:bg-[#F3F7FD] dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <FileText className="h-3.5 w-3.5 text-[#4A5D80]" />
                  Download as TXT
                </button>
                <button
                  type="button"
                  onClick={downloadPdf}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-[#0B1B3B] hover:bg-[#F3F7FD] dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <Download className="h-3.5 w-3.5 text-[#4A5D80]" />
                  Download as PDF
                </button>
                <div className="my-1 border-t border-[#0B1B3B]/8 dark:border-slate-800" />
                <button
                  type="button"
                  onClick={() => {
                    setExportOpen(false);
                    onExportDoc(conversationTitle, buildExportText(conversationTitle, messages));
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-[#1D4ED8] hover:bg-[#EAF1FC] dark:text-blue-400 dark:hover:bg-slate-800"
                >
                  <FileText className="h-3.5 w-3.5" />
                  Export to Google Docs
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setExportOpen(false);
                    onExportSlides(conversationTitle, messages);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-[#1D4ED8] hover:bg-[#EAF1FC] dark:text-blue-400 dark:hover:bg-slate-800"
                >
                  <Presentation className="h-3.5 w-3.5" />
                  Export to Google Slides
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Scrollable message thread */}
      <div className="flex-1 overflow-y-auto px-4 py-6 md:px-8">
        <div className="mx-auto max-w-3xl space-y-7">
          {messages.map((msg, idx) => {
            const isUser = msg.role === 'user';
            const isLastAssistant = !isUser && idx === messages.length - 1;
            const thinkKey = String(msg.id);
            const showThinking =
              expandedThinking[thinkKey] ?? (isStreaming && isLastAssistant && Boolean(msg.thinking || streamingThinking));
            const thinkingText = msg.thinking || (isStreaming && isLastAssistant ? streamingThinking : '');

            return (
              <div
                key={msg.id}
                className={`flex gap-3.5 ${isUser ? 'justify-end' : 'justify-start'}`}
              >
                {!isUser && (
                  <div className="mt-1 shrink-0">
                    <AetherisOrb size={28} active={isStreaming && isLastAssistant} />
                  </div>
                )}

                <div className={`min-w-0 ${isUser ? 'max-w-[82%]' : 'flex-1'}`}>
                  {isUser ? (
                    editingIndex === idx ? (
                      <div className="rounded-2xl border border-[#1D4ED8]/40 bg-white p-3 shadow-sm dark:bg-[#0E1729]">
                        <textarea
                          rows={3}
                          value={editDraft}
                          onChange={(e) => setEditDraft(e.target.value)}
                          className="w-full resize-none bg-transparent text-sm text-[#0B1B3B] focus:outline-none dark:text-white"
                        />
                        <div className="mt-2 flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingIndex(null)}
                            className="rounded-lg px-3 py-1.5 text-xs font-medium text-[#4A5D80] hover:bg-[#EDF3FB] dark:text-slate-300 dark:hover:bg-slate-800"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const draft = editDraft.trim();
                              setEditingIndex(null);
                              if (draft) onSendMessage(draft, [], idx);
                            }}
                            className="rounded-lg bg-[#1D4ED8] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1E40AF]"
                          >
                            Save &amp; Resend
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="group flex flex-col items-end">
                        <div className="rounded-[20px] rounded-br-md bg-gradient-to-br from-[#2563EB] to-[#1D4ED8] px-4 py-3 text-[15px] leading-relaxed text-white shadow-[0_10px_26px_rgba(37,99,235,0.28)]">
                          {msg.attachments && msg.attachments.length > 0 && (
                            <div className="mb-2 flex flex-wrap gap-2">
                              {msg.attachments.map((att, i) =>
                                att.kind === 'image' && att.dataBase64 ? (
                                  <img
                                    key={i}
                                    src={`data:${att.mimeType || 'image/png'};base64,${att.dataBase64}`}
                                    alt={att.name}
                                    referrerPolicy="no-referrer"
                                    className="max-h-40 rounded-lg border border-white/20 object-cover"
                                  />
                                ) : (
                                  <span key={i} className="font-mono text-xs text-blue-100">
                                    [{att.name}]
                                  </span>
                                ),
                              )}
                            </div>
                          )}
                          <p className="whitespace-pre-wrap break-words">{msg.content}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingIndex(idx);
                            setEditDraft(msg.content);
                          }}
                          aria-label="Edit message"
                          className="mt-1 inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] text-[#7B8EAD] opacity-0 transition-opacity hover:text-[#0B1B3B] group-hover:opacity-100 dark:hover:text-white"
                        >
                          <Pencil className="h-3 w-3" />
                          Edit
                        </button>
                      </div>
                    )
                  ) : (
                    <div className="rounded-[20px] rounded-tl-md border border-[#0B1B3B]/8 bg-white/88 px-4.5 py-3.5 shadow-[0_6px_24px_rgba(11,27,59,0.05)] backdrop-blur-md dark:border-white/[0.08] dark:bg-white/[0.045] dark:shadow-none">
                      {thinkingText && (
                        <div className="mb-3 rounded-xl border border-[#0B1B3B]/8 bg-[#F4F8FD] dark:border-slate-800 dark:bg-[#101C31]">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedThinking((prev) => ({
                                ...prev,
                                [thinkKey]: !showThinking,
                              }))
                            }
                            aria-expanded={showThinking}
                            className="flex w-full items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#4A5D80] hover:text-[#0B1B3B] dark:text-slate-300 dark:hover:text-white"
                          >
                            {showThinking ? (
                              <ChevronDown className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5" />
                            )}
                            <span>Reasoning trace</span>
                          </button>
                          {showThinking && (
                            <div className="border-t border-[#0B1B3B]/8 px-3.5 py-2.5 text-xs leading-relaxed text-[#4A5D80] whitespace-pre-wrap dark:border-slate-800 dark:text-slate-400">
                              {thinkingText}
                            </div>
                          )}
                        </div>
                      )}

                      {msg.content ? (
                        <MarkdownRenderer content={msg.content} />
                      ) : isStreaming && isLastAssistant ? (
                        <div className="inline-flex items-center gap-2 py-1 text-sm text-[#4A5D80] dark:text-slate-400">
                          <Loader2 className="h-4 w-4 animate-spin text-[#1D4ED8]" />
                          {selectedMode === 'image' ? 'Designing artwork...' : 'Thinking...'}
                        </div>
                      ) : null}

                      {msg.imageDesign && (
                        <ImageDesignCard design={msg.imageDesign} onNotify={onNotify} />
                      )}

                      {/* Grounded Citations (Web Search & Google Maps) */}
                      {msg.citations && msg.citations.length > 0 && (
                        <div className="mt-4 border-t border-[#0B1B3B]/8 pt-3 dark:border-slate-800">
                          <div className="mb-2 text-[11px] font-semibold text-[#7B8EAD] dark:text-slate-400">
                            Sources
                          </div>
                          <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                            {msg.citations.map((cite, cIdx) => (
                              <a
                                key={`${cite.url}-${cIdx}`}
                                href={cite.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:underline dark:text-blue-400"
                              >
                                {cite.type === 'map' ? (
                                  <MapPin className="h-3 w-3 shrink-0" />
                                ) : (
                                  <Globe className="h-3 w-3 shrink-0" />
                                )}
                                <span className="max-w-[220px] truncate">
                                  {cite.title || cite.url}
                                </span>
                                <ExternalLink className="h-2.5 w-2.5 shrink-0 opacity-70" />
                              </a>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Response action toolbar */}
                      {msg.content && (
                        <div className="mt-2.5 flex items-center gap-1 text-xs text-[#7B8EAD] dark:text-slate-400">
                          <button
                            type="button"
                            onClick={() => copyMessage(msg)}
                            aria-label="Copy response"
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 transition-colors hover:bg-[#EDF3FB] hover:text-[#0B1B3B] dark:hover:bg-slate-800 dark:hover:text-white"
                          >
                            {copiedId === msg.id ? (
                              <>
                                <Check className="h-3.5 w-3.5 text-[#1D4ED8] dark:text-blue-400" />
                                Copied
                              </>
                            ) : (
                              <>
                                <Copy className="h-3.5 w-3.5" />
                                Copy
                              </>
                            )}
                          </button>
                          {isLastAssistant && !isStreaming && (
                            <button
                              type="button"
                              onClick={onRegenerate}
                              aria-label="Regenerate response"
                              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 transition-colors hover:bg-[#EDF3FB] hover:text-[#0B1B3B] dark:hover:bg-slate-800 dark:hover:text-white"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              Regenerate
                            </button>
                          )}
                          {msg.model && (
                            <span className="ml-2 font-mono text-[11px] text-[#94A3B8] dark:text-slate-500">
                              {msg.model}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
          <div ref={scrollEndRef} />
        </div>
      </div>

      {/* Bottom pinned frosted composer */}
      <div className="px-4 pb-3.5 pt-2 md:px-6 md:pb-5">
        {composer}
      </div>
    </div>
  );
};
