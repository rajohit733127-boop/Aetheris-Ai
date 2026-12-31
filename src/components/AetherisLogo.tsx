import React from 'react';

interface AetherisLogoProps {
  size?: number;
  showText?: boolean;
  className?: string;
}

export const AetherisLogo: React.FC<AetherisLogoProps> = ({
  size = 28,
  showText = true,
  className = '',
}) => {
  const showAura = size >= 20;

  return (
    <span
      className={`group/logo inline-flex items-center gap-2.5 select-none whitespace-nowrap shrink-0 ${className}`}
    >
      <span
        className="relative inline-flex shrink-0 items-center justify-center rounded-full"
        style={{ width: size, height: size }}
      >
        {showAura && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -inset-1 rounded-full opacity-65 blur-md transition-opacity duration-300 group-hover/logo:opacity-100 aetheris-logo-aura"
          />
        )}
        <img
          src="/icon-192.png"
          alt="Aetheris AI logo"
          width={size}
          height={size}
          draggable={false}
          className="relative h-full w-full rounded-full object-cover ring-1 ring-white/35 shadow-[0_3px_12px_rgba(37,99,235,0.45)] transition-transform duration-300 group-hover/logo:scale-105"
        />
      </span>
      {showText && (
        <span className="font-display text-[17.5px] font-bold tracking-[-0.025em] bg-gradient-to-r from-[#0B1B3B] via-[#1D4ED8] to-[#6D28D9] bg-clip-text text-transparent dark:from-white dark:via-sky-200 dark:to-violet-300">
          Aetheris
        </span>
      )}
    </span>
  );
};
