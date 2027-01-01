import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

declare global {
  interface Window {
    __aetherisDeferredPrompt?: BeforeInstallPromptEvent | null;
  }
}

if (typeof window !== 'undefined') {
  // Capture beforeinstallprompt immediately so React never misses an early Android/Chrome event
  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    window.__aetherisDeferredPrompt = e as BeforeInstallPromptEvent;
  });

  window.addEventListener('appinstalled', () => {
    window.__aetherisDeferredPrompt = null;
  });

  // Register a real service worker in both dev and production so phones/browsers recognize installability
  if ('serviceWorker' in navigator) {
    if (import.meta.env.PROD) {
      registerSW({
        immediate: true,
        onRegisterError() {
          // Graceful fallback to classic /sw.js if Workbox register encounters a strict browser context
          navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
        },
      });
    } else {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
      });
    }
  }
}

createRoot(document.getElementById('root')!).render(<App />);
