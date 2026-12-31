import React from 'react';
import orbSrc from '../assets/images/aetheris_siri_orb_1798084293719.jpg';

interface AetherisOrbProps {
  size?: number;
  active?: boolean;
  className?: string;
}

export const AetherisOrb: React.FC<AetherisOrbProps> = ({
  size = 88,
  active = false,
  className = '',
}) => {
  const glowSize = Math.round(size * 1.55);
  const ringSize = Math.round(size * 1.24);
  const innerSize = Math.round(size);

  return (
    <div
      className={`relative inline-flex items-center justify-center shrink-0 select-none ${
        active ? 'aetheris-orb-active' : 'aetheris-orb-idle'
      } ${className}`}
      style={{ width: innerSize, height: innerSize }}
      aria-hidden="true"
    >
      {/* Ambient multi-hue aurora halo behind the orb */}
      <span
        className={`pointer-events-none absolute rounded-full blur-2xl transition-opacity duration-500 ${
          active
            ? 'opacity-90 dark:opacity-100 scale-115'
            : 'opacity-50 dark:opacity-80'
        }`}
        style={{
          width: glowSize,
          height: glowSize,
          background:
            'radial-gradient(circle at 32% 30%, rgba(56, 189, 248, 0.78), rgba(59, 130, 246, 0.6) 40%, rgba(139, 92, 246, 0.5) 70%, transparent 100%)',
        }}
      />

      {/* Orbiting luminous shimmer ring */}
      <span
        className="pointer-events-none absolute rounded-full aetheris-orb-ring"
        style={{
          width: ringSize,
          height: ringSize,
          border: '1px solid transparent',
          background:
            'conic-gradient(from 0deg, transparent 0%, rgba(56, 189, 248, 0.7) 18%, rgba(167, 139, 250, 0.55) 32%, transparent 52%, rgba(96, 165, 250, 0.45) 78%, transparent 100%) border-box',
          WebkitMask:
            'linear-gradient(#fff 0 0) padding-box, linear-gradient(#fff 0 0)',
          WebkitMaskComposite: 'xor',
          maskComposite: 'exclude',
        }}
      />

      {/* Crisp luminous sphere shell */}
      <div
        className="relative rounded-full overflow-hidden ring-1 ring-white/35 dark:ring-white/25 shadow-[0_14px_40px_rgba(37,99,235,0.34)] dark:shadow-[0_0_52px_rgba(56,189,248,0.4)] bg-[#061229]"
        style={{ width: innerSize, height: innerSize }}
      >
        <img
          src={orbSrc}
          alt="Aetheris AI"
          referrerPolicy="no-referrer"
          draggable={false}
          className="h-full w-full object-cover scale-[1.59]"
        />
        {/* Subtle glass specular sheen for light/dark depth */}
        <span className="pointer-events-none absolute inset-0 rounded-full bg-[radial-gradient(circle_at_28%_22%,rgba(255,255,255,0.36),transparent_42%),radial-gradient(circle_at_75%_82%,rgba(124,58,237,0.24),transparent_45%)]" />
      </div>
    </div>
  );
};
