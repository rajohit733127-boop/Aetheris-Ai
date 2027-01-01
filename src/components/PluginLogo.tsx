import React, { useMemo, useState } from 'react';

interface PluginLogoProps {
  name: string;
  website?: string;
  accent?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<PluginLogoProps['size']>, { box: string; img: string; text: string }> = {
  xs: { box: 'h-6 w-6 rounded-lg', img: 'h-4 w-4', text: 'text-[9px]' },
  sm: { box: 'h-9 w-9 rounded-xl', img: 'h-5 w-5', text: 'text-[10.5px]' },
  md: { box: 'h-10 w-10 rounded-xl', img: 'h-6 w-6', text: 'text-xs' },
  lg: { box: 'h-12 w-12 rounded-2xl', img: 'h-7 w-7', text: 'text-sm' },
};

function getHostname(website?: string): string {
  if (!website) return '';
  try {
    const u = new URL(website);
    return u.hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

function getInitials(name: string): string {
  return name
    .split(/[\s.&/]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
}

// Crisp instant inline brand marks for the flagship builder/creative plugins
// so they always render sharp at 0ms with zero external flicker.
function BrandSvg({ id, className }: { id: string; className: string }): React.ReactElement | null {
  switch (id) {
    case 'vercel':
      return (
        <svg viewBox="0 0 24 24" fill="#000000" className={className} aria-hidden="true">
          <path d="M12 2.2 23 21H1L12 2.2Z" />
        </svg>
      );
    case 'v0 by vercel':
    case 'v0':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path d="M3 7.5 7.2 17 11.4 7.5" stroke="#0B1220" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M13 7.5h4.2a3.3 3.3 0 0 1 3.3 3.3V17h-3.6a3.9 3.9 0 0 1-3.9-3.9V7.5Z" fill="#0B1220" />
        </svg>
      );
    case 'github':
      return (
        <svg viewBox="0 0 24 24" fill="#181717" className={className} aria-hidden="true">
          <path d="M12 .5a12 12 0 0 0-3.79 23.39c.6.11.82-.26.82-.58v-2.04c-3.34.73-4.04-1.61-4.04-1.61-.55-1.39-1.34-1.76-1.34-1.76-1.09-.75.08-.73.08-.73 1.2.09 1.84 1.24 1.84 1.24 1.07 1.83 2.81 1.3 3.5 1 .11-.78.42-1.3.76-1.6-2.67-.3-5.47-1.33-5.47-5.93 0-1.31.47-2.38 1.24-3.22-.13-.3-.54-1.52.12-3.18 0 0 1.01-.32 3.3 1.23a11.5 11.5 0 0 1 6 0c2.29-1.55 3.3-1.23 3.3-1.23.66 1.66.25 2.88.12 3.18.77.84 1.24 1.91 1.24 3.22 0 4.61-2.81 5.62-5.49 5.92.43.37.82 1.1.82 2.22v3.29c0 .32.22.7.83.58A12 12 0 0 0 12 .5Z" />
        </svg>
      );
    case 'figma':
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
          <path d="M8.5 2h3.5v6.67H8.5a3.33 3.33 0 1 1 0-6.67Z" fill="#F24E1E" />
          <path d="M12 2h3.5a3.33 3.33 0 1 1 0 6.67H12V2Z" fill="#FF7262" />
          <path d="M12 12a3.33 3.33 0 1 1 6.67 0A3.33 3.33 0 0 1 12 12Z" fill="#1ABCFE" />
          <path d="M5.17 18.67A3.33 3.33 0 0 1 8.5 15.33H12v3.34a3.33 3.33 0 1 1-6.83 0Z" fill="#0ACF83" />
          <path d="M5.17 12a3.33 3.33 0 0 1 3.33-3.33H12v6.66H8.5A3.33 3.33 0 0 1 5.17 12Z" fill="#A259FF" />
        </svg>
      );
    case 'replit':
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
          <rect x="4" y="2.5" width="8.5" height="6" rx="1.6" fill="#F26207" />
          <rect x="11.5" y="9" width="8.5" height="6" rx="1.6" fill="#F26207" />
          <rect x="4" y="15.5" width="8.5" height="6" rx="1.6" fill="#F26207" />
        </svg>
      );
    case 'canva':
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
          <defs>
            <linearGradient id="canvaGrad" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#00C4CC" />
              <stop offset="100%" stopColor="#7D2AE8" />
            </linearGradient>
          </defs>
          <circle cx="12" cy="12" r="11" fill="url(#canvaGrad)" />
          <path
            d="M15.4 14.9c-.8 1.2-2.2 2-3.7 2-2.4 0-4.1-1.9-4.1-4.6 0-3 2-5.3 4.6-5.3 1.5 0 2.7.8 3.2 2l-1.9.9c-.3-.6-.8-1-1.5-1-1.3 0-2.3 1.4-2.3 3.3 0 1.7.9 2.8 2.2 2.8.8 0 1.5-.4 1.9-1.1l1.6 1Z"
            fill="#FFFFFF"
          />
        </svg>
      );
    case 'lovable':
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
          <defs>
            <linearGradient id="lovableGrad" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#FF7A59" />
              <stop offset="48%" stopColor="#FF2E88" />
              <stop offset="100%" stopColor="#4F46E5" />
            </linearGradient>
          </defs>
          <path
            d="M6.5 3.5c2.2 0 4 1.8 4 4v4.7c0 .7.6 1.3 1.3 1.3H16c2.5 0 4.5 2 4.5 4.5S18.5 22 16 22H7.5A4 4 0 0 1 3.5 18V7.5c0-2.2 1.8-4 4-4Z"
            fill="url(#lovableGrad)"
          />
        </svg>
      );
    case 'bolt.new':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <rect x="2" y="2" width="20" height="20" rx="5" fill="#1389FD" />
          <path d="M13.6 5.5 7.4 13.2h4.2L10.3 18.5l6.3-7.8h-4.3l1.3-5.2Z" fill="#FFFFFF" />
        </svg>
      );
    case 'codesandbox':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="3" stroke="#151515" strokeWidth="2.8" />
        </svg>
      );
    default:
      return null;
  }
}

export const PluginLogo: React.FC<PluginLogoProps> = ({
  name,
  website,
  accent = 'from-sky-500 to-blue-700',
  size = 'md',
  className = '',
}) => {
  const s = SIZE_CLASSES[size];
  const lower = name.trim().toLowerCase();
  const hostname = useMemo(() => getHostname(website), [website]);
  const [sourceIdx, setSourceIdx] = useState(0);
  const sources = useMemo(() => {
    if (!hostname || hostname === 'aetheris.ai' || hostname === 'example.com') return [];
    return [
      `https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostname)}&sz=128`,
      `https://icons.duckduckgo.com/ip3/${encodeURIComponent(hostname)}.ico`,
    ];
  }, [hostname]);

  const inlineBrand = BrandSvg({ id: lower, className: s.img });
  if (inlineBrand) {
    return (
      <span
        className={`inline-flex shrink-0 items-center justify-center border border-[#0B1B3B]/10 bg-white shadow-[0_2px_8px_rgba(11,27,59,0.08)] dark:border-white/15 dark:bg-white ${s.box} ${className}`}
      >
        {inlineBrand}
      </span>
    );
  }

  if (sourceIdx < sources.length) {
    return (
      <span
        className={`inline-flex shrink-0 items-center justify-center overflow-hidden border border-[#0B1B3B]/10 bg-white shadow-[0_2px_8px_rgba(11,27,59,0.07)] dark:border-white/15 dark:bg-white ${s.box} ${className}`}
      >
        <img
          src={sources[sourceIdx]}
          alt={`${name} logo`}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setSourceIdx((i) => i + 1)}
          className={`object-contain ${s.img}`}
        />
      </span>
    );
  }

  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center bg-gradient-to-br ${accent} font-extrabold tracking-tight text-white shadow-sm ${s.box} ${s.text} ${className}`}
      aria-hidden="true"
    >
      {getInitials(name)}
    </span>
  );
};
