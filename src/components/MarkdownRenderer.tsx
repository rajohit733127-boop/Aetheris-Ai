import React, { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import rehypeHighlight from 'rehype-highlight';
import 'katex/dist/katex.min.css';
import 'highlight.js/styles/github-dark.css';
import {
  Copy,
  WrapText,
  Play,
  Code2,
  Columns2,
  RotateCcw,
  Download,
  Maximize2,
  Minimize2,
  Smartphone,
  Monitor,
  Sparkles,
} from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';

interface MarkdownRendererProps {
  content: string;
}

/** Robust clipboard helper with fallback for iOS Safari & sandboxed iframes. */
export async function copyTextSafely(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }
  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

/** Animated stroke-drawn SVG checkmark shown after a successful copy. */
export const AnimatedCheckmark: React.FC<{ className?: string }> = ({ className = 'h-3.5 w-3.5' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={3}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
  >
    <motion.path
      d="M5 13l4.5 4.5L19 7"
      initial={{ pathLength: 0, opacity: 0.4 }}
      animate={{ pathLength: 1, opacity: 1 }}
      transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
    />
  </svg>
);

interface CopyCodeButtonProps {
  text: string;
  label?: string;
  copiedLabel?: string;
  className?: string;
  ariaLabel?: string;
}

export const CopyCodeButton: React.FC<CopyCodeButtonProps> = ({
  text,
  label = 'Copy',
  copiedLabel = 'Copied!',
  className = '',
  ariaLabel = 'Copy code snippet',
}) => {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    const ok = await copyTextSafely(text);
    if (!ok) return;
    setCopied(true);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      setCopied(false);
      timerRef.current = null;
    }, 2000);
  };

  return (
    <motion.button
      type="button"
      onClick={() => void handleCopy()}
      whileTap={{ scale: 0.94 }}
      aria-label={copied ? 'Code copied to clipboard' : ariaLabel}
      aria-live="polite"
      className={`relative inline-flex min-w-[74px] items-center justify-center gap-1.5 overflow-hidden rounded-md px-2.5 py-1 text-xs font-medium transition-colors duration-200 ${
        copied
          ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/40'
          : 'bg-white/[0.08] text-slate-100 hover:bg-white/[0.16]'
      } ${className}`}
    >
      <AnimatePresence mode="wait" initial={false}>
        {copied ? (
          <motion.span
            key="copied"
            initial={{ opacity: 0, scale: 0.72, y: 2 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.78, y: -2 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <AnimatedCheckmark className="h-3.5 w-3.5 text-emerald-300" />
            <span>{copiedLabel}</span>
          </motion.span>
        ) : (
          <motion.span
            key="copy"
            initial={{ opacity: 0, scale: 0.85, y: 2 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.8, y: -2 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            className="inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Copy className="h-3.5 w-3.5" />
            <span>{label}</span>
          </motion.span>
        )}
      </AnimatePresence>
    </motion.button>
  );
};

function isRunnableHtml(language: string, code: string): boolean {
  const lang = language.toLowerCase();
  if (lang === 'html' || lang === 'htm' || lang === 'svg') return true;
  if (lang === 'xml' && /<svg[\s>]/i.test(code)) return true;
  return /<!doctype\s+html|<html[\s>]/i.test(code);
}

function buildRunnableHtmlDocument(language: string, code: string): string {
  const trimmed = code.trim();
  if (/<!doctype\s+html|<html[\s>]/i.test(trimmed)) return trimmed;
  if (language.toLowerCase() === 'svg' || /^<svg[\s>]/i.test(trimmed)) {
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<style>
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; background: linear-gradient(135deg,#0f172a,#1e1b4b,#0c4a6e); padding: 20px; }
  svg { max-width: 100%; max-height: 90vh; border-radius: 16px; box-shadow: 0 20px 50px rgba(0,0,0,.45); }
</style>
</head>
<body>${trimmed}</body>
</html>`;
  }
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<style>
  * { box-sizing: border-box; }
  body { margin: 0; padding: 20px; font-family: system-ui, -apple-system, sans-serif; background: linear-gradient(135deg,#f8fafc,#eef2ff); color: #0f172a; min-height: 100vh; }
</style>
</head>
<body>
${trimmed}
</body>
</html>`;
}

function getLangAccent(language: string): string {
  const lang = language.toLowerCase();
  if (lang === 'html' || lang === 'htm') return 'text-orange-300 bg-orange-500/15 border-orange-400/30';
  if (lang === 'css' || lang === 'scss') return 'text-sky-300 bg-sky-500/15 border-sky-400/30';
  if (lang === 'js' || lang === 'javascript' || lang === 'jsx') return 'text-amber-300 bg-amber-500/15 border-amber-400/30';
  if (lang === 'ts' || lang === 'typescript' || lang === 'tsx') return 'text-blue-300 bg-blue-500/15 border-blue-400/30';
  if (lang === 'py' || lang === 'python') return 'text-emerald-300 bg-emerald-500/15 border-emerald-400/30';
  if (lang === 'svg') return 'text-fuchsia-300 bg-fuchsia-500/15 border-fuchsia-400/30';
  return 'text-sky-300 bg-sky-500/15 border-sky-400/25';
}

export const CodeBlock: React.FC<{ className?: string; children?: React.ReactNode }> = ({
  className,
  children,
}) => {
  const [wrapLines, setWrapLines] = useState(false);
  const match = /language-([\w-]+)/.exec(className || '');
  const language = match ? match[1] : 'text';

  const extractText = (node: React.ReactNode): string => {
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(extractText).join('');
    if (React.isValidElement(node)) {
      return extractText((node.props as { children?: React.ReactNode }).children);
    }
    return '';
  };

  const rawCode = extractText(children).replace(/\n$/, '');
  const lineCount = Math.max(1, rawCode.split('\n').length);
  const runnable = useMemo(() => isRunnableHtml(language, rawCode), [language, rawCode]);
  const isCompleteDoc = useMemo(() => /<!doctype\s+html|<html[\s>]/i.test(rawCode), [rawCode]);

  const [viewMode, setViewMode] = useState<'code' | 'preview' | 'split'>(() =>
    runnable && isCompleteDoc ? 'preview' : 'code',
  );
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [expanded, setExpanded] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const srcDoc = useMemo(
    () => (runnable ? buildRunnableHtmlDocument(language, rawCode) : ''),
    [runnable, language, rawCode],
  );

  const handleDownloadHtml = () => {
    const content = runnable ? srcDoc : rawCode;
    const ext = runnable ? (language.toLowerCase() === 'svg' ? 'svg' : 'html') : 'txt';
    const blob = new Blob([content], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aetheris-creation.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const codePane = (
    <div className="flex min-w-0 flex-1 items-stretch overflow-hidden bg-[#0b152a]">
      {!wrapLines && (
        <div
          aria-hidden="true"
          className="select-none shrink-0 border-r border-white/[0.08] bg-[#081022] py-3.5 pl-3 pr-2.5 text-right font-mono text-[12.5px] leading-[1.55rem] tabular-nums text-slate-500"
        >
          {Array.from({ length: lineCount }, (_, idx) => (
            <div key={idx} className="h-[1.55rem] leading-[1.55rem]">
              {idx + 1}
            </div>
          ))}
        </div>
      )}
      <pre
        className={`m-0 flex-1 bg-[#0b152a] py-3.5 px-4 font-mono text-[12.5px] leading-[1.55rem] ${
          wrapLines ? 'whitespace-pre-wrap break-words overflow-x-hidden' : 'overflow-x-auto whitespace-pre'
        } ${expanded ? 'max-h-[75vh] overflow-y-auto' : 'max-h-[460px] overflow-y-auto'}`}
      >
        <code className={`${className || ''} block !bg-transparent !p-0 font-mono text-[12.5px] leading-[1.55rem]`}>
          {children}
        </code>
      </pre>
    </div>
  );

  // Strictly sandboxed iframe (allow-scripts allow-forms allow-modals WITHOUT allow-same-origin)
  const previewPane = (
    <div className="flex flex-1 flex-col items-center justify-center bg-[radial-gradient(circle_at_top,#1e293b,#0b1120)] p-2 sm:p-3">
      <div
        className={`overflow-hidden rounded-xl border border-white/15 bg-white shadow-2xl transition-all duration-200 ${
          device === 'mobile' ? 'w-[375px] max-w-full' : 'w-full'
        }`}
      >
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-100 px-3 py-1.5 text-[10.5px] font-medium text-slate-500">
          <div className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-rose-400" />
            <span className="h-2.5 w-2.5 rounded-full bg-amber-400" />
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
          </div>
          <span className="truncate font-mono text-[10px] text-slate-500">
            Interactive Sandbox · {device === 'mobile' ? '375px' : 'Live'}
          </span>
          <span className="text-emerald-600 font-semibold">LIVE</span>
        </div>
        <iframe
          key={reloadKey}
          title={`Live ${language.toUpperCase()} preview`}
          srcDoc={srcDoc}
          sandbox="allow-scripts allow-forms allow-modals"
          referrerPolicy="no-referrer"
          className={`w-full border-0 bg-white ${expanded ? 'h-[72vh]' : 'h-[400px] sm:h-[440px]'}`}
        />
      </div>
    </div>
  );

  const shell = (
    <div
      className={`overflow-hidden border bg-[#081022] text-slate-100 shadow-[0_10px_28px_rgba(4,7,18,0.28)] ${
        expanded
          ? 'fixed inset-3 z-50 flex flex-col rounded-2xl border-sky-400/35 sm:inset-6'
          : 'my-3.5 rounded-2xl border-[#0B1B3B]/15 dark:border-white/[0.14]'
      }`}
    >
      {/* Colorful Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-gradient-to-r from-[#0f1b33] via-[#131e3a] to-[#0f1b33] px-3 py-2 text-xs text-slate-300">
        <div className="flex items-center gap-2 min-w-0">
          <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] font-bold lowercase ${getLangAccent(language)}`}>
            {runnable && <Sparkles className="h-3 w-3" />}
            {language}
          </span>
          <span className="text-[11px] tabular-nums text-slate-400">
            {lineCount} {lineCount === 1 ? 'line' : 'lines'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {runnable && (
            <div className="inline-flex rounded-lg border border-white/10 bg-[#081022]/80 p-0.5 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setViewMode('preview')}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 transition-colors ${
                  viewMode === 'preview'
                    ? 'bg-gradient-to-r from-emerald-500 to-teal-500 text-white shadow-sm'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Play className="h-3 w-3 fill-current" />
                Live
              </button>
              <button
                type="button"
                onClick={() => setViewMode('code')}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 transition-colors ${
                  viewMode === 'code'
                    ? 'bg-gradient-to-r from-blue-500 to-indigo-500 text-white shadow-sm'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Code2 className="h-3 w-3" />
                Code
              </button>
              <button
                type="button"
                onClick={() => setViewMode('split')}
                className={`hidden sm:inline-flex items-center gap-1 rounded-md px-2 py-1 transition-colors ${
                  viewMode === 'split'
                    ? 'bg-gradient-to-r from-violet-500 to-fuchsia-500 text-white shadow-sm'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Columns2 className="h-3 w-3" />
                Split
              </button>
            </div>
          )}

          {runnable && (viewMode === 'preview' || viewMode === 'split') && (
            <>
              <button
                type="button"
                onClick={() => setDevice((d) => (d === 'desktop' ? 'mobile' : 'desktop'))}
                title={device === 'desktop' ? 'Switch to mobile width' : 'Switch to full width'}
                aria-label="Toggle responsive preview width"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-white/[0.08] text-slate-200 hover:bg-white/[0.16]"
              >
                {device === 'desktop' ? <Smartphone className="h-3.5 w-3.5" /> : <Monitor className="h-3.5 w-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => setReloadKey((k) => k + 1)}
                title="Reload interactive preview"
                aria-label="Reload preview"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-white/[0.08] text-slate-200 hover:bg-white/[0.16]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={handleDownloadHtml}
                title="Download standalone HTML file"
                aria-label="Download HTML file"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-white/[0.08] text-slate-200 hover:bg-white/[0.16]"
              >
                <Download className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setExpanded((e) => !e)}
                title={expanded ? 'Exit fullscreen' : 'Expand fullscreen'}
                aria-label={expanded ? 'Exit fullscreen preview' : 'Expand fullscreen preview'}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-white/[0.08] text-slate-200 hover:bg-white/[0.16]"
              >
                {expanded ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
              </button>
            </>
          )}

          {(!runnable || viewMode === 'code' || viewMode === 'split') && (
            <button
              type="button"
              onClick={() => setWrapLines((prev) => !prev)}
              aria-label={wrapLines ? 'Disable line wrapping' : 'Enable line wrapping'}
              aria-pressed={wrapLines}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                wrapLines ? 'bg-sky-500/20 text-sky-200' : 'text-slate-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              <WrapText className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Wrap</span>
            </button>
          )}

          <CopyCodeButton text={rawCode} />
        </div>
      </div>

      {/* Body Content */}
      <div className={`flex min-h-0 flex-1 ${viewMode === 'split' ? 'flex-col lg:flex-row' : 'flex-col'}`}>
        {runnable && viewMode === 'preview' && previewPane}
        {(!runnable || viewMode === 'code') && codePane}
        {runnable && viewMode === 'split' && (
          <>
            <div className="min-w-0 flex-1 border-b border-white/10 lg:border-r lg:border-b-0">
              {codePane}
            </div>
            <div className="min-w-0 flex-1">{previewPane}</div>
          </>
        )}
      </div>
    </div>
  );

  return expanded ? (
    <>
      <div
        className="fixed inset-0 z-40 bg-black/75 backdrop-blur-sm"
        onClick={() => setExpanded(false)}
        aria-hidden="true"
      />
      {shell}
    </>
  ) : (
    shell
  );
};

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = ({ content }) => {
  return (
    <div className="aetheris-prose break-words text-[14.5px] leading-[1.72] sm:text-[15.25px]">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex, rehypeHighlight]}
        components={{
          pre({ children }) {
            const child = React.Children.toArray(children)[0];
            if (React.isValidElement(child)) {
              const props = child.props as { className?: string; children?: React.ReactNode };
              return <CodeBlock className={props.className}>{props.children}</CodeBlock>;
            }
            return <pre>{children}</pre>;
          },
          a({ href, children }) {
            const safeHref =
              typeof href === 'string' && /^(https?:|mailto:)/i.test(href) ? href : '#';
            return (
              <a href={safeHref} target="_blank" rel="noopener noreferrer">
                {children}
              </a>
            );
          },
          table({ children }) {
            return (
              <div className="my-3 overflow-x-auto rounded-lg">
                <table>{children}</table>
              </div>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
};
