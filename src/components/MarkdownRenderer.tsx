import React, { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import rehypeHighlight from 'rehype-highlight';
import 'katex/dist/katex.min.css';
import 'highlight.js/styles/github-dark.css';
import { Check, Copy, WrapText } from 'lucide-react';

interface MarkdownRendererProps {
  content: string;
}

const CodeBlock: React.FC<{ className?: string; children?: React.ReactNode }> = ({
  className,
  children,
}) => {
  const [copied, setCopied] = useState(false);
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

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(rawCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be restricted in sandboxed context
    }
  };

  return (
    <div className="my-3.5 overflow-hidden rounded-xl border border-[#0B1B3B]/10 bg-[#081022] text-slate-100 shadow-[0_8px_24px_rgba(4,7,18,0.22)] dark:border-white/[0.12]">
      <div className="flex items-center justify-between gap-2 border-b border-white/10 bg-[#0f1b33] px-3.5 py-2 text-xs text-slate-300">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-mono font-semibold lowercase text-sky-300">{language}</span>
          <span className="text-[11px] tabular-nums text-slate-400">
            {lineCount} {lineCount === 1 ? 'line' : 'lines'}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setWrapLines((prev) => !prev)}
            aria-label={wrapLines ? 'Disable line wrapping' : 'Enable line wrapping'}
            aria-pressed={wrapLines}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
              wrapLines
                ? 'bg-sky-500/20 text-sky-200'
                : 'text-slate-300 hover:bg-white/10 hover:text-white'
            }`}
          >
            <WrapText className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Wrap</span>
          </button>
          <button
            type="button"
            onClick={handleCopy}
            aria-label="Copy code snippet"
            className="inline-flex items-center gap-1.5 rounded-md bg-white/[0.06] px-2.5 py-1 text-xs font-medium text-slate-100 transition-colors hover:bg-white/15"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-300" />
                Copied
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                Copy
              </>
            )}
          </button>
        </div>
      </div>

      <div className="flex items-stretch overflow-hidden bg-[#0b152a]">
        {!wrapLines && (
          <div
            aria-hidden="true"
            className="select-none shrink-0 border-r border-white/[0.08] bg-[#081022] py-3.5 pl-3 pr-2.5 text-right font-mono text-[13px] leading-[1.6rem] tabular-nums text-slate-500"
          >
            {Array.from({ length: lineCount }, (_, idx) => (
              <div key={idx} className="h-[1.6rem] leading-[1.6rem]">
                {idx + 1}
              </div>
            ))}
          </div>
        )}
        <pre
          className={`m-0 flex-1 bg-[#0b152a] py-3.5 px-4 font-mono text-[13px] leading-[1.6rem] ${
            wrapLines ? 'whitespace-pre-wrap break-words overflow-x-hidden' : 'overflow-x-auto whitespace-pre'
          }`}
        >
          <code className={`${className || ''} block !bg-transparent !p-0 font-mono text-[13px] leading-[1.6rem]`}>
            {children}
          </code>
        </pre>
      </div>
    </div>
  );
};

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = ({ content }) => {
  return (
    <div className="aetheris-prose break-words">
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
