import { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export type InstallBrowserKind =
  | 'ios-safari'
  | 'ios-other'
  | 'in-app'
  | 'samsung'
  | 'firefox'
  | 'android-chromium'
  | 'desktop-chromium'
  | 'other';

function detectBrowserKind(): { kind: InstallBrowserKind; isIOS: boolean; isAndroid: boolean; isInApp: boolean } {
  if (typeof navigator === 'undefined') {
    return { kind: 'other', isIOS: false, isAndroid: false, isInApp: false };
  }
  const ua = navigator.userAgent || '';
  const l = ua.toLowerCase();
  const isIPadOS = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  const isIOS = /iphone|ipad|ipod/.test(l) || isIPadOS;
  const isAndroid = /android/.test(l);
  const isInApp =
    /fban|fbav|instagram|whatsapp|telegram|line\/|twitter|snapchat|linkedin|micromessenger|wv\)/.test(l) ||
    (isIOS && /crios|fxios|edgios/.test(l) === false && !/safari/.test(l));

  if (isInApp) return { kind: 'in-app', isIOS, isAndroid, isInApp: true };
  if (isIOS) {
    const isAltIOS = /crios|fxios|edgios|opios/.test(l);
    return { kind: isAltIOS ? 'ios-other' : 'ios-safari', isIOS: true, isAndroid: false, isInApp: false };
  }
  if (/samsungbrowser/.test(l)) return { kind: 'samsung', isIOS: false, isAndroid, isInApp: false };
  if (/firefox|fxios/.test(l)) return { kind: 'firefox', isIOS: false, isAndroid, isInApp: false };
  if (/chrome|chromium|edg|opr\//.test(l)) {
    return { kind: isAndroid ? 'android-chromium' : 'desktop-chromium', isIOS: false, isAndroid, isInApp: false };
  }
  return { kind: 'other', isIOS: false, isAndroid, isInApp: false };
}

function checkStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: window-controls-overlay)').matches ||
    window.matchMedia('(display-mode: minimal-ui)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(() => {
    if (typeof window !== 'undefined' && window.__aetherisDeferredPrompt) {
      return window.__aetherisDeferredPrompt;
    }
    return null;
  });
  const [isInstalled, setIsInstalled] = useState<boolean>(() => checkStandalone());
  const [platform, setPlatform] = useState(() => detectBrowserKind());

  useEffect(() => {
    setPlatform(detectBrowserKind());
    setIsInstalled(checkStandalone());

    if (window.__aetherisDeferredPrompt) {
      setDeferredPrompt(window.__aetherisDeferredPrompt);
    }

    const mqStandalone = window.matchMedia('(display-mode: standalone)');
    const handleDisplayChange = () => setIsInstalled(checkStandalone());

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      const promptEvent = e as BeforeInstallPromptEvent;
      window.__aetherisDeferredPrompt = promptEvent;
      setDeferredPrompt(promptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
      window.__aetherisDeferredPrompt = null;
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    if (typeof mqStandalone.addEventListener === 'function') {
      mqStandalone.addEventListener('change', handleDisplayChange);
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
      if (typeof mqStandalone.removeEventListener === 'function') {
        mqStandalone.removeEventListener('change', handleDisplayChange);
      }
    };
  }, []);

  const install = async (): Promise<boolean> => {
    const promptEvent = deferredPrompt || window.__aetherisDeferredPrompt;
    if (!promptEvent) return false;
    try {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      window.__aetherisDeferredPrompt = null;
      setDeferredPrompt(null);
      if (outcome === 'accepted') {
        setIsInstalled(true);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  };

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS: platform.isIOS,
    isAndroid: platform.isAndroid,
    isInApp: platform.isInApp,
    browserKind: platform.kind,
    install,
  };
}
