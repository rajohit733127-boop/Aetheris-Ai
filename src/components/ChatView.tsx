import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  ChevronLeft,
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
  Gamepad2,
  Mic,
  MicOff,
  Sparkles,
  Search,
} from 'lucide-react';
import { jsPDF } from 'jspdf';
import { MarkdownRenderer } from './MarkdownRenderer';
import { ImageDesignCard } from './ImageDesignCard';
import { AetherisOrb } from './AetherisOrb';
import { AetherisLogo } from './AetherisLogo';
import { WaitingGame } from './WaitingGame';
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

interface SpeechRecognitionResultAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionResultAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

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

const QUICK_ACTION_CHIPS: Array<{
  label: string;
  prompt: string;
  mode: ChatMode;
  icon: React.ReactNode;
}> = [
  {
    label: 'Explain Quantum Computing',
    prompt: 'Explain quantum computing simply with qubits, superposition, and a real-world analogy.',
    mode: 'reasoning',
    icon: <Brain className="h-3.5 w-3.5 text-[#6366F1] dark:text-violet-300" />,
  },
  {
    label: 'Write Python code',
    prompt: 'Write clean Python code for a task manager CLI with JSON persistence and error handling.',
    mode: 'coding',
    icon: <Code2 className="h-3.5 w-3.5 text-[#2563EB] dark:text-sky-300" />,
  },
  {
    label: 'Search latest AI news',
    prompt: 'Search the latest major AI news and summarize the top breakthroughs briefly.',
    mode: 'search',
    icon: <Globe className="h-3.5 w-3.5 text-[#0284C7] dark:text-cyan-300" />,
  },
  {
    label: 'Build a study plan',
    prompt: 'Create a focused 7-day study plan for mastering algebra and basic physics.',
    mode: 'study',
    icon: <GraduationCap className="h-3.5 w-3.5 text-[#7C3AED] dark:text-purple-300" />,
  },
  {
    label: 'Find places near me',
    prompt: 'Find notable libraries and quiet study spots near me.',
    mode: 'maps',
    icon: <MapPin className="h-3.5 w-3.5 text-[#0EA5E9] dark:text-sky-300" />,
  },
  {
    label: 'Design a space logo',
    prompt: 'Design a clean minimalist glowing SVG logo for a futuristic space club.',
    mode: 'image',
    icon: <Wand2 className="h-3.5 w-3.5 text-[#4F46E5] dark:text-indigo-300" />,
  },
  {
    label: 'Quiz me on science',
    prompt: 'Give me a fun 5-question multiple-choice science quiz and wait for my answers.',
    mode: 'chat',
    icon: <Sparkles className="h-3.5 w-3.5 text-[#2563EB] dark:text-blue-300" />,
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
  const [gameOpen, setGameOpen] = useState(true);
  const [gameDismissed, setGameDismissed] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [speechSupported] = useState<boolean>(() => Boolean(getSpeechRecognitionCtor()));
  const [chatSearchOpen, setChatSearchOpen] = useState(false);
  const [chatSearchQuery, setChatSearchQuery] = useState('');

  const chatSearchInputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const voiceBaseTextRef = useRef('');
  const voiceFinalRef = useRef('');
  const inputRef = useRef(input);
  inputRef.current = input;

  useEffect(() => {
    setChatSearchQuery('');
    setChatSearchOpen(false);
  }, [conversationTitle, hasActiveConversation]);

  useEffect(() => {
    if (chatSearchOpen) {
      window.setTimeout(() => chatSearchInputRef.current?.focus(), 40);
    }
  }, [chatSearchOpen]);

  const normalizedChatQuery = chatSearchQuery.trim().toLowerCase();
  const indexedMessages = useMemo(() => {
    const all = messages.map((msg, originalIndex) => ({ msg, originalIndex }));
    if (!normalizedChatQuery) return all;
    return all.filter(({ msg }) => {
      const contentHit = (msg.content || '').toLowerCase().includes(normalizedChatQuery);
      const thinkingHit = (msg.thinking || '').toLowerCase().includes(normalizedChatQuery);
      const attachmentHit = Array.isArray(msg.attachments)
        ? msg.attachments.some((a) => (a.name || '').toLowerCase().includes(normalizedChatQuery))
        : false;
      const citationHit = Array.isArray(msg.citations)
        ? msg.citations.some(
            (c) =>
              (c.title || '').toLowerCase().includes(normalizedChatQuery) ||
              (c.url || '').toLowerCase().includes(normalizedChatQuery),
          )
        : false;
      return contentHit || thinkingHit || attachmentHit || citationHit;
    });
  }, [messages, normalizedChatQuery]);

  const SAFE_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
  const safeExternalUrl = (raw?: string): string | null => {
    if (!raw || typeof raw !== 'string') return null;
    try {
      const parsed = new URL(raw);
      return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null;
    } catch {
      return null;
    }
  };

  useEffect(() => {
    if (isStreaming) {
      setGameDismissed(false);
      setGameOpen(true);
    }
  }, [isStreaming]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const scrollEndRef = useRef<HTMLDivElement>(null);
  const chipsScrollRef = useRef<HTMLDivElement>(null);

  const scrollChips = (dir: -1 | 1) => {
    chipsScrollRef.current?.scrollBy({ left: dir * 240, behavior: 'smooth' });
  };

  const chatModels = models.filter(
    (m) => m.enabled && (CHAT_MODEL_IDS as readonly string[]).includes(m.modelId),
  );
  const _selectedModel = selectedModel;
  const _onSelectModel = onSelectModel;
  void _selectedModel;
  void _onSelectModel;
  void chatModels;

  useEffect(() => {
    if (normalizedChatQuery) return;
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, isStreaming, streamingThinking, normalizedChatQuery]);

  useEffect(() => {
    if (!textareaRef.current) return;
    textareaRef.current.style.height = 'auto';
    textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 180)}px`;
  }, [input]);

  const stopListening = () => {
    const rec = recognitionRef.current;
    if (rec) {
      recognitionRef.current = null;
      try {
        rec.stop();
      } catch {
        // Already stopped
      }
    }
    setIsListening(false);
  };

  const toggleVoiceInput = () => {
    if (isListening) {
      stopListening();
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      onNotify('Voice input is not supported in this browser. Try Chrome, Edge, or Safari.', 'error');
      return;
    }
    try {
      const recognition = new Ctor();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = navigator.language || 'en-US';
      voiceBaseTextRef.current = inputRef.current.trim();
      voiceFinalRef.current = '';

      recognition.onstart = () => {
        setIsListening(true);
      };

      recognition.onresult = (event) => {
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          const text = res?.[0]?.transcript || '';
          if (res.isFinal) {
            voiceFinalRef.current += (voiceFinalRef.current ? ' ' : '') + text.trim();
          } else {
            interim += text;
          }
        }
        const combined = [voiceBaseTextRef.current, voiceFinalRef.current, interim.trim()]
          .filter(Boolean)
          .join(' ');
        setInput(combined);
      };

      recognition.onerror = (event) => {
        const code = event.error;
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          onNotify('Microphone access was blocked. Please allow microphone permission in your browser.', 'error');
        } else if (code === 'no-speech') {
          onNotify('No speech detected. Try speaking again.', 'info');
        } else if (code === 'audio-capture') {
          onNotify('No microphone found. Check your audio input device.', 'error');
        } else if (code !== 'aborted') {
          onNotify('Voice input stopped unexpectedly. Please try again.', 'error');
        }
        setIsListening(false);
        recognitionRef.current = null;
      };

      recognition.onend = () => {
        setIsListening(false);
        recognitionRef.current = null;
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch {
      setIsListening(false);
      recognitionRef.current = null;
      onNotify('Unable to start voice input. Please try again.', 'error');
    }
  };

  useEffect(() => {
    return () => {
      const rec = recognitionRef.current;
      if (rec) {
        recognitionRef.current = null;
        try {
          rec.abort();
        } catch {
          // ignore cleanup error
        }
      }
    };
  }, []);

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (isStreaming) return;
    if (isListening) stopListening();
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
      {/* Quick-action one-tap suggestion chips carousel */}
      <div
        className="mb-1.5 flex items-center gap-1 sm:mb-2 sm:gap-1.5"
        role="region"
        aria-label="Quick prompt suggestions"
      >
        <button
          type="button"
          onClick={() => scrollChips(-1)}
          aria-label="Scroll suggestions left"
          className="hidden h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[#0B1B3B]/10 bg-white/80 text-[#4A5D80] transition-colors hover:bg-[#EAF1FC] hover:text-[#1D4ED8] sm:inline-flex dark:border-white/10 dark:bg-white/[0.06] dark:text-slate-300 dark:hover:bg-white/[0.12] dark:hover:text-white"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </button>
        <div
          ref={chipsScrollRef}
          className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto scroll-smooth py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {QUICK_ACTION_CHIPS.map((chip) => (
            <button
              key={chip.label}
              type="button"
              disabled={isStreaming}
              onClick={() => {
                if (isListening) stopListening();
                onSelectMode(chip.mode);
                onSendMessage(chip.prompt, []);
              }}
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#0B1B3B]/10 bg-white/85 px-2.5 py-1 text-[11px] font-medium text-[#1E3156] shadow-[0_2px_8px_rgba(11,27,59,0.04)] backdrop-blur-md transition-all hover:-translate-y-0.5 hover:border-[#3B82F6]/45 hover:bg-[#EAF1FC] hover:text-[#1D4ED8] active:scale-[0.98] disabled:opacity-45 whitespace-nowrap sm:gap-1.5 sm:px-3 sm:py-1.5 sm:text-xs dark:border-white/[0.12] dark:bg-white/[0.06] dark:text-slate-200 dark:shadow-none dark:hover:border-sky-400/40 dark:hover:bg-white/[0.12] dark:hover:text-white"
            >
              {chip.icon}
              <span>{chip.label}</span>
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => scrollChips(1)}
          aria-label="Scroll suggestions right"
          className="hidden h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[#0B1B3B]/10 bg-white/80 text-[#4A5D80] transition-colors hover:bg-[#EAF1FC] hover:text-[#1D4ED8] sm:inline-flex dark:border-white/10 dark:bg-white/[0.06] dark:text-slate-300 dark:hover:bg-white/[0.12] dark:hover:text-white"
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Sleek frosted bottom composer */}
      <form
        onSubmit={handleSubmit}
        className="aetheris-composer rounded-[18px] transition-all focus-within:border-[#3B82F6]/60 focus-within:shadow-[0_18px_48px_rgba(37,99,235,0.2)] sm:rounded-[24px]"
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

        {isListening && (
          <div className="flex items-center gap-2 px-4 pt-2.5 text-xs font-medium text-rose-600 dark:text-rose-300">
            <span className="h-2 w-2 rounded-full bg-rose-500 animate-pulse" aria-hidden="true" />
            <span>Listening… speak now (click mic to stop)</span>
          </div>
        )}

        <textarea
          ref={textareaRef}
          rows={1}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={isListening ? 'Listening...' : 'Message Aetheris...'}
          aria-label="Message input"
          className="min-h-[40px] w-full resize-none bg-transparent px-3.5 pt-2.5 pb-1 text-[14px] leading-snug text-[#0B1B3B] placeholder-[#6F84A6] focus:outline-none sm:min-h-[54px] sm:px-5 sm:pt-4 sm:pb-2 sm:text-[15px] sm:leading-relaxed dark:text-white dark:placeholder-slate-400"
        />

        <div className="flex flex-nowrap items-center justify-between gap-1.5 px-2.5 pb-2 pt-0.5 sm:gap-2 sm:px-3.5 sm:pb-3 sm:pt-1">
          <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto pr-2 [mask-image:linear-gradient(to_right,black_90%,transparent)] [scrollbar-width:none] sm:gap-1.5 sm:[mask-image:none] [&::-webkit-scrollbar]:hidden">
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
              className="inline-flex h-7 items-center gap-1.5 rounded-full border border-[#0B1B3B]/10 bg-[#F2F6FC] px-2 text-xs font-medium text-[#314466] transition-colors hover:bg-[#E4EEFB] hover:text-[#0B1B3B] whitespace-nowrap shrink-0 sm:h-8 sm:px-3 dark:border-white/10 dark:bg-white/[0.06] dark:text-slate-200 dark:hover:bg-white/[0.12] dark:hover:text-white"
            >
              <Paperclip className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Files</span>
            </button>
            <button
              type="button"
              onClick={() => imageInputRef.current?.click()}
              title="Attach image"
              aria-label="Attach image"
              className="inline-flex h-7 items-center gap-1.5 rounded-full border border-[#0B1B3B]/10 bg-[#F2F6FC] px-2 text-xs font-medium text-[#314466] transition-colors hover:bg-[#E4EEFB] hover:text-[#0B1B3B] whitespace-nowrap shrink-0 sm:h-8 sm:px-3 dark:border-white/10 dark:bg-white/[0.06] dark:text-slate-200 dark:hover:bg-white/[0.12] dark:hover:text-white"
            >
              <ImagePlus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Images</span>
            </button>
            <div className="mx-0.5 h-3.5 w-px bg-[#0B1B3B]/10 dark:bg-white/10 shrink-0 sm:h-4" aria-hidden="true" />
            {MODE_OPTIONS.filter((m) => m.id !== 'chat').map((mode) => {
              const active = selectedMode === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => onSelectMode(active ? 'chat' : mode.id)}
                  className={`inline-flex h-7 items-center gap-1 rounded-full border px-2 text-[11px] font-medium transition-all whitespace-nowrap shrink-0 sm:h-8 sm:gap-1.5 sm:px-2.5 sm:text-xs ${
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

          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            <button
              type="button"
              onClick={toggleVoiceInput}
              disabled={isStreaming}
              aria-label={isListening ? 'Stop voice input' : 'Start voice input'}
              aria-pressed={isListening}
              title={
                speechSupported
                  ? isListening
                    ? 'Stop voice input'
                    : 'Voice input (speech-to-text)'
                  : 'Voice input unavailable in this browser'
              }
              className={`inline-flex h-8 w-8 items-center justify-center rounded-full border transition-all shrink-0 disabled:opacity-40 sm:h-9 sm:w-9 ${
                isListening
                  ? 'border-rose-500/60 bg-rose-500 text-white shadow-[0_0_18px_rgba(244,63,94,0.55)] animate-pulse'
                  : 'border-[#0B1B3B]/10 bg-[#F2F6FC] text-[#314466] hover:bg-[#E4EEFB] hover:text-[#1D4ED8] dark:border-white/12 dark:bg-white/[0.06] dark:text-slate-200 dark:hover:bg-white/[0.14] dark:hover:text-white'
              }`}
            >
              {isListening ? <MicOff className="h-3.5 w-3.5 sm:h-4 sm:w-4" /> : <Mic className="h-3.5 w-3.5 sm:h-4 sm:w-4" />}
            </button>
            {isStreaming ? (
              <button
                type="button"
                onClick={onStopStreaming}
                aria-label="Stop generating"
                className="inline-flex h-8 items-center gap-1 rounded-full bg-[#0B1B3B] px-2.5 text-[11px] font-semibold text-white transition-colors hover:bg-red-600 sm:h-9 sm:gap-1.5 sm:px-3.5 sm:text-xs dark:bg-white/15 dark:hover:bg-red-600 whitespace-nowrap shrink-0"
              >
                <Square className="h-3 w-3 fill-current sm:h-3.5 sm:w-3.5" />
                Stop
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim() && attachments.length === 0}
                aria-label="Send message"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-[#2563EB] via-[#3B82F6] to-[#6366F1] text-white shadow-[0_6px_18px_rgba(37,99,235,0.4)] transition-all hover:brightness-110 disabled:opacity-40 disabled:shadow-none sm:h-9 sm:w-9"
              >
                <ArrowUp className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              </button>
            )}
          </div>
        </div>
      </form>
      <p className="mt-1 flex items-center justify-center gap-1 px-1 text-center text-[9.5px] leading-snug text-[#647899] sm:mt-2 sm:gap-1.5 sm:px-2 sm:text-[11px] dark:text-slate-400">
        <AetherisLogo size={14} showText={false} className="shrink-0" />
        <span className="hidden sm:inline">Aetheris AI can make mistakes. Verify important details. · </span>
        <span className="font-semibold text-[#1D4ED8] dark:text-sky-300">Made by Rohit Roy</span>
        <span className="text-[#4A5D80] dark:text-slate-300"> · PM Shri JNV, Class VIII</span>
      </p>
    </div>
  );

  if (messages.length === 0) {
    return (
      <div className="flex h-full flex-col">
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-3 py-2 sm:px-4 sm:py-3 md:px-8">
          <motion.div
            initial={{ opacity: 0, y: 12, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.44, ease: [0.22, 1, 0.36, 1] }}
            className="relative w-full max-w-[880px] overflow-hidden rounded-2xl border border-[#2563EB]/25 bg-[#050914] p-4 shadow-[0_18px_50px_rgba(37,99,235,0.22)] sm:rounded-[28px] sm:p-7 md:p-8 dark:border-white/12"
          >
            <img
              src="/aetheris-banner.jpg"
              alt="Aetheris AI banner with glowing cyan, blue, and violet aurora waves"
              className="pointer-events-none absolute inset-0 h-full w-full object-cover object-right opacity-90"
            />
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#050914]/94 via-[#050914]/70 to-[#050914]/25" />
            <div className="relative z-10 flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center sm:gap-6">
              <div className="min-w-0 flex-1 text-left">
                <div className="mb-2 flex flex-wrap items-center gap-2 sm:mb-3">
                  <AetherisLogo
                    size={28}
                    className="[&_span:last-child]:text-white [&_span:last-child]:bg-none"
                  />
                  <span className="rounded-full border border-sky-300/25 bg-sky-400/12 px-2 py-0.5 text-[9.5px] font-semibold uppercase tracking-wider text-sky-200 backdrop-blur-md sm:px-2.5 sm:text-[10.5px]">
                    By Rohit Roy · PM Shri JNV
                  </span>
                </div>
                <h1 className="font-display text-[1.45rem] font-bold leading-tight tracking-[-0.03em] text-white [text-wrap:balance] sm:text-[clamp(1.85rem,3.6vw,2.65rem)]">
                  What can I help you with?
                </h1>
                <p className="mt-1 max-w-lg text-[12px] leading-snug text-slate-200/90 [text-wrap:balance] sm:mt-2 sm:text-[14.5px] sm:leading-relaxed">
                  Reason deeply, write production code, redesign images, or explore live ideas with Free, Plus &amp; Pro models.
                </p>
              </div>
              <div className="hidden shrink-0 sm:block">
                <AetherisOrb size={86} active={isStreaming} />
              </div>
            </div>
          </motion.div>

          <div className="mt-2.5 grid w-full max-w-[880px] grid-cols-1 gap-1.5 sm:mt-5 sm:gap-3 md:grid-cols-3 md:gap-4">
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
                className="aetheris-glass-card group flex flex-row items-center gap-2.5 rounded-xl p-2.5 text-left hover:border-[#3B82F6]/45 sm:flex-col sm:items-start sm:gap-0 sm:rounded-2xl sm:p-4"
              >
                <div className="flex items-center gap-2.5 shrink-0">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#EAF1FC] sm:h-8 sm:w-8 sm:rounded-xl dark:bg-white/[0.08]">
                    {item.icon}
                  </span>
                  <span className="hidden font-display text-[13.5px] font-semibold text-[#0B1B3B] group-hover:text-[#1D4ED8] sm:inline dark:text-white dark:group-hover:text-sky-300">
                    {item.title}
                  </span>
                </div>
                <div className="min-w-0 flex-1 sm:mt-3">
                  <div className="truncate font-display text-[12.5px] font-semibold text-[#0B1B3B] group-hover:text-[#1D4ED8] sm:hidden dark:text-white">
                    {item.title}
                  </div>
                  <p className="line-clamp-1 text-[11px] leading-snug text-[#4A5D80] sm:line-clamp-none sm:text-xs sm:leading-relaxed dark:text-slate-300/85">
                    {item.quote}
                  </p>
                </div>
              </motion.button>
            ))}
          </div>
        </div>

        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.38, delay: 0.18, ease: [0.22, 1, 0.36, 1] }}
          className="shrink-0 px-2.5 pb-1.5 pt-1 sm:px-3 sm:pb-2.5 sm:pt-2 md:px-8 md:pb-6"
        >
          {composer}
        </motion.div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      {/* Contextual conversation utility strip */}
      <div className="flex items-center justify-between gap-2 border-b border-[#0B1B3B]/8 px-2.5 py-1.5 sm:gap-4 sm:px-4 sm:py-2 md:px-6 dark:border-white/[0.06]">
        <div className="min-w-0 truncate font-display text-[13px] font-semibold text-[#0B1B3B] sm:text-sm dark:text-white">
          {conversationTitle || 'Active Conversation'}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              setChatSearchOpen((prev) => {
                const next = !prev;
                if (!next) setChatSearchQuery('');
                return next;
              });
            }}
            aria-label={chatSearchOpen ? 'Close search in conversation' : 'Search in conversation'}
            aria-expanded={chatSearchOpen}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              chatSearchOpen || normalizedChatQuery
                ? 'border-[#1D4ED8]/35 bg-[#EAF1FC] text-[#1D4ED8] dark:border-sky-400/40 dark:bg-sky-500/15 dark:text-sky-300'
                : 'border-[#0B1B3B]/10 bg-white text-[#4A5D80] hover:text-[#0B1B3B] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:text-white'
            }`}
          >
            <Search className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Find</span>
          </button>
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

      {/* Instant full-text in-conversation search bar */}
      {chatSearchOpen && (
        <div className="border-b border-[#0B1B3B]/8 bg-white/75 px-4 py-2 backdrop-blur-md md:px-6 dark:border-white/[0.06] dark:bg-[#081022]/85">
          <div className="mx-auto flex max-w-3xl items-center gap-2 rounded-xl border border-[#0B1B3B]/12 bg-white px-3 py-1.5 shadow-sm focus-within:border-[#3B82F6]/60 dark:border-white/12 dark:bg-white/[0.06]">
            <Search className="h-4 w-4 shrink-0 text-[#647899] dark:text-slate-400" />
            <input
              ref={chatSearchInputRef}
              type="text"
              role="searchbox"
              enterKeyHint="search"
              value={chatSearchQuery}
              onChange={(e) => setChatSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setChatSearchQuery('');
                  setChatSearchOpen(false);
                }
              }}
              placeholder="Filter messages in this chat (text, code, reasoning, sources)..."
              aria-label="Search messages in conversation"
              className="min-w-0 flex-1 bg-transparent text-sm text-[#0B1B3B] placeholder-[#6F84A6] focus:outline-none dark:text-white dark:placeholder-slate-400"
            />
            {normalizedChatQuery && (
              <span className="shrink-0 rounded-md bg-[#EAF1FC] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[#1D4ED8] dark:bg-sky-500/15 dark:text-sky-300">
                {indexedMessages.length} / {messages.length}
              </span>
            )}
            {chatSearchQuery && (
              <button
                type="button"
                onClick={() => setChatSearchQuery('')}
                aria-label="Clear search filter"
                className="rounded-md p-1 text-[#647899] transition-colors hover:bg-[#EDF3FB] hover:text-[#0B1B3B] dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setChatSearchQuery('');
                setChatSearchOpen(false);
              }}
              aria-label="Close search bar"
              className="rounded-md px-2 py-1 text-xs font-medium text-[#4A5D80] transition-colors hover:bg-[#EDF3FB] hover:text-[#0B1B3B] dark:text-slate-300 dark:hover:bg-white/10 dark:hover:text-white"
            >
              Done
            </button>
          </div>
        </div>
      )}

      {/* Scrollable message thread */}
      <div className="flex-1 overflow-y-auto px-2.5 py-3 sm:px-4 sm:py-6 md:px-8">
        <div className="mx-auto max-w-3xl space-y-4 sm:space-y-7">
          {normalizedChatQuery && indexedMessages.length === 0 && (
            <div className="rounded-2xl border border-[#0B1B3B]/10 bg-white/85 px-6 py-8 text-center backdrop-blur-md dark:border-white/[0.1] dark:bg-white/[0.04]">
              <Search className="mx-auto mb-2.5 h-6 w-6 text-[#647899] dark:text-slate-400" />
              <p className="font-display text-sm font-semibold text-[#0B1B3B] dark:text-white">
                No messages match &ldquo;{chatSearchQuery.trim()}&rdquo;
              </p>
              <p className="mt-1 text-xs text-[#4A5D80] dark:text-slate-400">
                Try another word or clear the filter to view the full conversation.
              </p>
              <button
                type="button"
                onClick={() => setChatSearchQuery('')}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#1E40AF]"
              >
                Clear filter
              </button>
            </div>
          )}
          {indexedMessages.map(({ msg, originalIndex: idx }) => {
            const isUser = msg.role === 'user';
            const isLastAssistant = !isUser && idx === messages.length - 1;
            const thinkKey = String(msg.id);
            const showThinking =
              expandedThinking[thinkKey] ?? (isStreaming && isLastAssistant && Boolean(msg.thinking || streamingThinking));
            const thinkingText = msg.thinking || (isStreaming && isLastAssistant ? streamingThinking : '');
            const isMatchHighlighted = Boolean(normalizedChatQuery);

            return (
              <div
                key={msg.id}
                className={`flex gap-2 sm:gap-3.5 ${isUser ? 'justify-end' : 'justify-start'}`}
              >
                {!isUser && (
                  <div className="mt-0.5 shrink-0 scale-[0.86] sm:mt-1 sm:scale-100">
                    <AetherisOrb size={28} active={isStreaming && isLastAssistant} />
                  </div>
                )}

                <div
                  className={`min-w-0 ${
                    isUser
                      ? 'max-w-[88%] sm:max-w-[82%]'
                      : `flex-1 ${
                          isMatchHighlighted
                            ? 'rounded-2xl bg-[#3B82F6]/[0.05] px-3.5 py-2.5 -my-1 ring-1 ring-[#3B82F6]/35'
                            : ''
                        }`
                  }`}
                >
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
                        <div
                          className={`rounded-[16px] rounded-br-md bg-gradient-to-br from-[#2563EB] to-[#1D4ED8] px-3 py-2 text-[14px] leading-relaxed text-white shadow-[0_10px_26px_rgba(37,99,235,0.28)] sm:rounded-[20px] sm:px-4 sm:py-3 sm:text-[15px] ${
                            isMatchHighlighted
                              ? 'ring-2 ring-sky-400/75 ring-offset-2 ring-offset-[#F4F8FF] dark:ring-offset-[#040914]'
                              : ''
                          }`}
                        >
                          {msg.attachments && msg.attachments.length > 0 && (
                            <div className="mb-2 flex flex-wrap gap-2">
                              {msg.attachments.map((att, i) => {
                                const safeMime =
                                  att.mimeType && SAFE_IMAGE_MIMES.has(att.mimeType.toLowerCase())
                                    ? att.mimeType.toLowerCase()
                                    : 'image/png';
                                return att.kind === 'image' && att.dataBase64 ? (
                                  <img
                                    key={i}
                                    src={`data:${safeMime};base64,${att.dataBase64}`}
                                    alt={att.name}
                                    referrerPolicy="no-referrer"
                                    className="max-h-40 rounded-lg border border-white/20 object-cover"
                                  />
                                ) : (
                                  <span key={i} className="font-mono text-xs text-blue-100">
                                    [{att.name}]
                                  </span>
                                );
                              })}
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
                    <div className="rounded-[16px] rounded-tl-md border border-[#0B1B3B]/8 bg-white/88 px-3 py-2.5 shadow-[0_6px_24px_rgba(11,27,59,0.05)] backdrop-blur-md sm:rounded-[20px] sm:px-4.5 sm:py-3.5 dark:border-white/[0.08] dark:bg-white/[0.045] dark:shadow-none">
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
                        <>
                          <MarkdownRenderer content={msg.content} />
                          {isStreaming && isLastAssistant && (
                            <div className="mt-2.5 flex items-center gap-2">
                              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#4A5D80] dark:text-slate-400">
                                <Loader2 className="h-3 w-3 animate-spin text-[#2563EB]" />
                                Streaming response...
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setGameDismissed(false);
                                  setGameOpen((prev) => !prev);
                                }}
                                className="inline-flex items-center gap-1 rounded-full border border-[#3B82F6]/25 bg-[#EAF1FC] px-2.5 py-0.5 text-[11px] font-semibold text-[#1D4ED8] transition-colors hover:bg-[#dbeafe] dark:border-sky-400/25 dark:bg-sky-500/10 dark:text-sky-300"
                              >
                                <Gamepad2 className="h-3 w-3" />
                                {gameOpen && !gameDismissed ? 'Hide game' : 'Play Star Catch'}
                              </button>
                            </div>
                          )}
                          {isStreaming && isLastAssistant && gameOpen && !gameDismissed && (
                            <WaitingGame
                              compact
                              onDismiss={() => setGameDismissed(true)}
                            />
                          )}
                        </>
                      ) : isStreaming && isLastAssistant ? (
                        <div className="py-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="inline-flex items-center gap-2 text-sm font-medium text-[#4A5D80] dark:text-slate-300">
                              <Loader2 className="h-4 w-4 animate-spin text-[#2563EB]" />
                              {selectedMode === 'image' ? 'Designing artwork...' : 'Aetheris is thinking...'}
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setGameDismissed(false);
                                setGameOpen((prev) => !prev);
                              }}
                              className="inline-flex items-center gap-1 rounded-full border border-[#3B82F6]/25 bg-[#EAF1FC] px-2.5 py-1 text-[11px] font-semibold text-[#1D4ED8] transition-colors hover:bg-[#dbeafe] dark:border-sky-400/25 dark:bg-sky-500/10 dark:text-sky-300"
                            >
                              <Gamepad2 className="h-3 w-3" />
                              {gameOpen && !gameDismissed ? 'Hide game' : 'Play while waiting'}
                            </button>
                          </div>
                          {gameOpen && !gameDismissed && (
                            <WaitingGame onDismiss={() => setGameDismissed(true)} />
                          )}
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
                            {msg.citations.map((cite, cIdx) => {
                              const safeUrl = safeExternalUrl(cite.url);
                              if (!safeUrl) return null;
                              return (
                                <a
                                  key={`${safeUrl}-${cIdx}`}
                                  href={safeUrl}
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
                                    {cite.title || safeUrl}
                                  </span>
                                  <ExternalLink className="h-2.5 w-2.5 shrink-0 opacity-70" />
                                </a>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Response action toolbar */}
                      {msg.content && (
                        <>
                          <div className="mt-2.5 flex flex-wrap items-center gap-1 text-xs text-[#7B8EAD] dark:text-slate-400">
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
                              <>
                                <button
                                  type="button"
                                  onClick={onRegenerate}
                                  aria-label="Regenerate response"
                                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 transition-colors hover:bg-[#EDF3FB] hover:text-[#0B1B3B] dark:hover:bg-slate-800 dark:hover:text-white"
                                >
                                  <RotateCcw className="h-3.5 w-3.5" />
                                  Regenerate
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setGameDismissed(false);
                                    setGameOpen((prev) => !prev || gameDismissed);
                                  }}
                                  aria-label="Toggle Star Catch mini-game"
                                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 transition-colors hover:bg-[#EDF3FB] hover:text-[#1D4ED8] dark:hover:bg-slate-800 dark:hover:text-sky-300"
                                >
                                  <Gamepad2 className="h-3.5 w-3.5" />
                                  {gameOpen && !gameDismissed ? 'Hide Game' : 'Play Game'}
                                </button>
                              </>
                            )}
                            {msg.model && (
                              <span className="ml-2 text-[11px] font-medium text-[#647899] dark:text-slate-400">
                                {models.find((m) => m.modelId === msg.model)?.displayName || msg.model}
                              </span>
                            )}
                          </div>
                          {isLastAssistant && !isStreaming && gameOpen && !gameDismissed && (
                            <WaitingGame compact onDismiss={() => setGameDismissed(true)} />
                          )}
                        </>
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
      <div className="px-2.5 pb-1.5 pt-1 sm:px-4 sm:pb-3.5 sm:pt-2 md:px-6 md:pb-5">
        {composer}
      </div>
    </div>
  );
};
