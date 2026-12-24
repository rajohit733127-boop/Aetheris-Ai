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
  return (
    <span className={`inline-flex items-center gap-2.5 select-none whitespace-nowrap shrink-0 ${className}`}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 36 36"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect width="36" height="36" rx="10" fill="#0B1B3B" className="dark:fill-[#1D4ED8]" />
        <path
          d="M18 7L27.5 24.5H22.8L18 15.2L13.2 24.5H8.5L18 7Z"
          fill="#FFFFFF"
        />
        <path
          d="M14.8 24.5L18 19L21.2 24.5L18 28.5L14.8 24.5Z"
          fill="#60A5FA"
          className="dark:fill-[#BFDBFE]"
        />
      </svg>
      {showText && (
        <span className="font-display text-[17px] font-bold tracking-[-0.025em] text-[#0B1B3B] dark:text-white">
          Aetheris
        </span>
      )}
    </span>
  );
};
