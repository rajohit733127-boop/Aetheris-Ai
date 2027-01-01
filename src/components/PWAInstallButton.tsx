import React, { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Copy, Download, ExternalLink, MoreVertical, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall, type InstallBrowserKind } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'header' | 'card';
}

function getGuideContent(kind: InstallBrowserKind): {
  title: string;
  subtitle: string;
  steps: string[];
  icon: 'share' | 'menu' | 'download' | 'external';
} {
  switch (kind) {
    case 'in-app':
      return {
        title: 'Open in Chrome or Safari',
        subtitle: 'In-app browsers (WhatsApp, Instagram, Facebook) block home screen installation.',
        steps: [
          'Tap the menu button (⋯ or ⋮) at the top or bottom of this screen.',
          'Choose "Open in Chrome", "Open in Safari", or "Open in External Browser".',
          'Once opened, tap "Install App" or "Add to Home Screen".',
        ],
        icon: 'external',
      };
    case 'ios-safari':
      return {
        title: 'Install on iPhone or iPad',
        subtitle: 'Add Aurai AI directly to your Home Screen for full-screen launch.',
        steps: [
          'Tap the Share button in Safari’s toolbar.',
          'Scroll down and select "Add to Home Screen".',
          'Tap "Add" in the top-right corner to finish.',
        ],
        icon: 'share',
      };
    case 'ios-other':
      return {
        title: 'Install on iPhone or iPad',
        subtitle: 'Your browser supports Home Screen web apps via Share.',
        steps: [
          'Tap the Share icon in the address bar or toolbar.',
          'Choose "Add to Home Screen" (or open this link in Safari if missing).',
          'Tap "Add" to launch Aurai AI like an app.',
        ],
        icon: 'share',
      };
    case 'samsung':
      return {
        title: 'Install in Samsung Internet',
        subtitle: 'Save Aurai AI to your phone’s app drawer and home screen.',
        steps: [
          'Tap the Menu icon (≡) at the bottom right.',
          'Tap "Add page to" and choose "App screen" or "Home screen".',
          'Confirm "Add" to install Aurai AI.',
        ],
        icon: 'menu',
      };
    case 'firefox':
      return {
        title: 'Install in Firefox',
        subtitle: 'Add Aurai AI to your Home Screen for quick standalone access.',
        steps: [
          'Tap the three-dot menu (⋮) in Firefox.',
          'Tap "Install" or "Add to Home screen".',
          'Confirm "Add" to place Aurai AI on your screen.',
        ],
        icon: 'menu',
      };
    case 'android-chromium':
      return {
        title: 'Install on Android',
        subtitle: 'Install Aurai AI for instant launch and offline shell support.',
        steps: [
          'Tap the three-dot menu (⋮) in the top-right corner.',
          'Tap "Install app" or "Add to Home screen".',
          'Tap "Install" to add Aurai AI to your app drawer.',
        ],
        icon: 'menu',
      };
    default:
      return {
        title: 'Install Aurai AI',
        subtitle: 'Use Aurai AI in its own fast, distraction-free app window.',
        steps: [
          'Look for the Install icon in your browser address bar or open the browser menu.',
          'Choose "Install Aurai AI" or "Add to Home Screen".',
          'Launch Aurai anytime right from your desktop or home screen.',
        ],
        icon: 'download',
      };
  }
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ variant = 'header' }) => {
  const { isInstallable, isInstalled, isIOS, isInApp, browserKind, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copied, setCopied] = useState(false);

  if (isInstalled) {
    if (variant === 'card') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
          <Check className="h-4 w-4 shrink-0" />
          Installed on this device
        </span>
      );
    }
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (!accepted) {
        return;
      }
      return;
    }
    setShowGuide(true);
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      setCopied(false);
    }
  };

  // In header: show on installable Chromium, iOS, or in-app browsers; in Settings card: always show
  if (variant === 'header' && !isInstallable && !isIOS && !isInApp) {
    return null;
  }

  const guide = getGuideContent(browserKind);

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        aria-label={isInstallable ? 'Install Aurai AI app' : 'How to install Aurai AI app'}
        className={
          variant === 'card'
            ? 'inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#4F46E5] px-5 text-sm font-semibold text-white shadow-[0_6px_18px_rgba(37,99,235,0.28)] transition-all hover:brightness-110 active:scale-[0.97] whitespace-nowrap shrink-0'
            : 'inline-flex h-9 items-center justify-center gap-1.5 rounded-full border border-[#2563EB]/25 bg-gradient-to-r from-[#2563EB]/12 to-[#4F46E5]/12 px-2.5 text-xs font-semibold text-[#1D4ED8] backdrop-blur-md transition-all hover:from-[#2563EB]/20 hover:to-[#4F46E5]/20 active:scale-[0.97] whitespace-nowrap shrink-0 sm:px-3 dark:border-blue-400/25 dark:text-blue-200'
        }
      >
        <Download className="h-3.5 w-3.5 shrink-0" />
        <span className={variant === 'header' ? 'hidden sm:inline' : ''}>
          {isInstallable ? 'Install App' : isInApp ? 'Open App' : isIOS ? 'Install' : 'Install App'}
        </span>
      </button>

      <AnimatePresence>
        {showGuide && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-50 flex items-end justify-center bg-[#050914]/65 p-0 backdrop-blur-sm sm:items-center sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pwa-install-guide-title"
            onClick={() => setShowGuide(false)}
          >
            <motion.div
              initial={{ opacity: 0, y: 24, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 18, scale: 0.98 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              className="relative w-full max-w-sm rounded-t-3xl border border-[#0B1B3B]/10 bg-white p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] text-[#0B1B3B] shadow-2xl sm:rounded-3xl dark:border-white/12 dark:bg-[#0D1528] dark:text-white"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-[#0B1B3B]/15 sm:hidden dark:bg-white/20" />
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close install instructions"
                className="absolute right-4 top-4 inline-flex h-9 w-9 items-center justify-center rounded-full text-[#7B8EAD] transition-colors hover:bg-[#EDF3FB] hover:text-[#0B1B3B] dark:hover:bg-white/10 dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>

              <div className="mb-3 inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-[#2563EB]/12 text-[#2563EB] dark:bg-blue-500/20 dark:text-blue-300">
                {guide.icon === 'share' ? (
                  <Share className="h-5 w-5" />
                ) : guide.icon === 'menu' ? (
                  <MoreVertical className="h-5 w-5" />
                ) : guide.icon === 'external' ? (
                  <ExternalLink className="h-5 w-5" />
                ) : (
                  <Smartphone className="h-5 w-5" />
                )}
              </div>

              <h3 id="pwa-install-guide-title" className="font-display text-lg font-bold tracking-tight">
                {guide.title}
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-[#4A5D80] dark:text-slate-400">
                {guide.subtitle}
              </p>

              <ol className="mt-4 space-y-2.5 text-sm leading-relaxed text-[#334669] dark:text-slate-200">
                {guide.steps.map((step, i) => (
                  <li key={step} className="flex items-start gap-2.5">
                    <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#2563EB]/12 text-[11px] font-bold text-[#1D4ED8] tabular-nums dark:bg-blue-500/20 dark:text-blue-300">
                      {i + 1}
                    </span>
                    <span>{step}</span>
                  </li>
                ))}
              </ol>

              <div className="mt-5 flex items-center gap-2">
                {isInApp && (
                  <button
                    type="button"
                    onClick={() => void handleCopyLink()}
                    className="inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#0B1B3B]/15 bg-[#F4F8FD] px-3 text-sm font-semibold text-[#0B1B3B] transition-all hover:bg-[#E7EFFB] active:scale-[0.98] dark:border-white/15 dark:bg-white/[0.06] dark:text-white dark:hover:bg-white/[0.12]"
                  >
                    {copied ? <Check className="h-4 w-4 text-emerald-500" /> : <Copy className="h-4 w-4" />}
                    {copied ? 'Copied!' : 'Copy link'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowGuide(false)}
                  className="inline-flex h-11 flex-1 items-center justify-center rounded-xl bg-gradient-to-r from-[#2563EB] to-[#4F46E5] px-4 text-sm font-semibold text-white transition-all hover:brightness-110 active:scale-[0.98]"
                >
                  Got it
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
};
