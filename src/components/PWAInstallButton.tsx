import React, { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'header' | 'card';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ variant = 'header' }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    if (variant === 'card') {
      return (
        <span className="inline-flex items-center rounded-full border border-emerald-500/30 bg-emerald-500/12 px-3 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
          Installed on this device
        </span>
      );
    }
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setShowIOSGuide(true);
  };

  // In header: show when installable OR on iOS Safari; in Settings card: always show helpful install button
  if (variant === 'header' && !isInstallable && !isIOS) {
    return null;
  }

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        aria-label={isInstallable ? 'Install Aetheris AI app' : 'How to install Aetheris AI app'}
        className={
          variant === 'card'
            ? 'inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#4F46E5] px-4 text-sm font-semibold text-white shadow-[0_6px_18px_rgba(37,99,235,0.3)] transition-all hover:brightness-110 active:scale-[0.98]'
            : 'inline-flex h-9 items-center gap-1.5 rounded-full border border-[#2563EB]/25 bg-gradient-to-r from-[#2563EB]/12 to-[#4F46E5]/12 px-3 text-xs font-semibold text-[#1D4ED8] backdrop-blur-md transition-all hover:from-[#2563EB]/20 hover:to-[#4F46E5]/20 active:scale-[0.97] whitespace-nowrap shrink-0 dark:border-blue-400/25 dark:text-blue-200'
        }
      >
        <Download className="h-3.5 w-3.5 shrink-0" />
        <span className={variant === 'header' ? 'hidden sm:inline' : ''}>
          {isInstallable ? 'Install App' : isIOS ? 'Install on iOS' : 'Install App'}
        </span>
      </button>

      {showIOSGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#050914]/70 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-install-guide-title"
          onClick={() => setShowIOSGuide(false)}
        >
          <div
            className="relative w-full max-w-sm rounded-3xl border border-white/12 bg-white p-6 text-[#0B1B3B] shadow-2xl dark:bg-[#0D1528] dark:text-white"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              aria-label="Close install instructions"
              className="absolute right-4 top-4 rounded-full p-1.5 text-[#7B8EAD] hover:bg-[#EDF3FB] hover:text-[#0B1B3B] dark:hover:bg-white/10 dark:hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
            <div className="mb-3 inline-flex h-10 w-10 items-center justify-center rounded-2xl bg-[#2563EB]/12 text-[#2563EB] dark:bg-blue-500/20 dark:text-blue-300">
              {isIOS ? <Share className="h-5 w-5" /> : <Download className="h-5 w-5" />}
            </div>
            <h3 id="pwa-install-guide-title" className="font-display text-lg font-bold">
              {isIOS ? 'Install on iPhone or iPad' : 'Install Aetheris AI'}
            </h3>
            {isIOS ? (
              <ol className="mt-3 space-y-2 text-sm leading-relaxed text-[#4A5D80] dark:text-slate-300">
                <li>1. Tap the <strong>Share</strong> button in Safari&apos;s toolbar.</li>
                <li>2. Scroll down and tap <strong>Add to Home Screen</strong>.</li>
                <li>3. Tap <strong>Add</strong> to launch Aetheris like a native app.</li>
              </ol>
            ) : (
              <ol className="mt-3 space-y-2 text-sm leading-relaxed text-[#4A5D80] dark:text-slate-300">
                <li>1. Open your browser menu (⋮) or address bar install icon.</li>
                <li>2. Choose <strong>Install Aetheris AI</strong> or <strong>Add to Home Screen</strong>.</li>
                <li>3. Launch Aetheris anytime in its own standalone window.</li>
              </ol>
            )}
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="mt-5 w-full rounded-xl bg-gradient-to-r from-[#2563EB] to-[#4F46E5] py-2.5 text-sm font-semibold text-white transition-all hover:brightness-110"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
};
