import React from 'react';

interface AetherisOrbProps {
  size?: number;
  active?: boolean;
  className?: string;
}

const ORB_SRC = '/src/assets/images/aetheris_siri_orb_1798084293719.jpg';

export const AetherisOrb: React.FC<AetherisOrbProps> = ({
  size = 88,
  active = false,
  className = '',
}) => {
  const glowSize = Math.round(size * 1.45);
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
            ? 'opacity-85 dark:opacity-95 scale-110'
            : 'opacity-45 dark:opacity-75'
        }`}
        style={{
          width: glowSize,
          height: glowSize,
          background:
            'radial-gradient(circle at 32% 30%, rgba(56, 189, 248, 0.72), rgba(59, 130, 246, 0.56) 42%, rgba(139, 92, 246, 0.45) 70%, transparent 100%)',
        }}
      />

      {/* Crisp luminous sphere shell */}
      <div
        className="relative rounded-full overflow-hidden ring-1 ring-white/30 dark:ring-white/25 shadow-[0_12px_36px_rgba(37,99,235,0.3)] dark:shadow-[0_0_44px_rgba(56,189,248,0.34)] bg-[#061229]"
        style={{ width: innerSize, height: innerSize }}
      >
        <img
          src={ORB_SRC}
          alt="Aetheris AI"
          referrerPolicy="no-referrer"
          draggable={false}
          className="h-full w-full object-cover scale-[1.52]"
        />
        {/* Subtle glass specular sheen for light/dark depth */}
        <span className="pointer-events-none absolute inset-0 rounded-full bg-[radial-gradient(circle_at_28%_22%,rgba(255,255,255,0.32),transparent_42%),radial-gradient(circle_at_75%_82%,rgba(124,58,237,0.22),transparent_45%)]" />
      </div>
    </div>
  );
};
