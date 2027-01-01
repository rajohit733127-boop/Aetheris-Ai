import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        injectRegister: false,
        manifestFilename: 'manifest.webmanifest',
        includeAssets: [
          'favicon.png',
          'apple-touch-icon.png',
          'icon.svg',
          'icon-192.png',
          'icon-512.png',
          'icon-maskable-512.png',
          'aetheris-orb.jpg',
          'og-card.jpg',
          'aetheris-banner.jpg',
        ],
        manifest: {
          id: '/',
          name: 'Aurai AI',
          short_name: 'Aurai',
          description: 'Fast AI chat, reasoning, coding, live @plugins, voice dictation, and keyless image design assistant by Rohit Roy.',
          theme_color: '#050914',
          background_color: '#050914',
          display: 'standalone',
          display_override: ['window-controls-overlay', 'standalone', 'minimal-ui'],
          orientation: 'any',
          lang: 'en-IN',
          dir: 'ltr',
          start_url: '/',
          scope: '/',
          prefer_related_applications: false,
          categories: ['productivity', 'education', 'utilities'],
          icons: [
            {
              src: '/icon-192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/icon-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/icon-maskable-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
          screenshots: [
            {
              src: '/og-card.jpg',
              sizes: '1200x630',
              type: 'image/jpeg',
              form_factor: 'wide',
              label: 'Aurai AI workspace with multi-model chat, plugins, and image design',
            },
            {
              src: '/aetheris-banner.jpg',
              sizes: '1376x768',
              type: 'image/jpeg',
              form_factor: 'wide',
              label: 'Aurai AI visual design and research assistant',
            },
          ],
          shortcuts: [
            {
              name: 'New Chat',
              short_name: 'Chat',
              description: 'Start a new conversation with Aurai AI',
              url: '/',
              icons: [{src: '/icon-192.png', sizes: '192x192', type: 'image/png'}],
            },
            {
              name: 'Plugins & Apps',
              short_name: 'Plugins',
              description: 'Browse and connect live apps and studio tools',
              url: '/plugins',
              icons: [{src: '/icon-192.png', sizes: '192x192', type: 'image/png'}],
            },
            {
              name: 'Plans & Billing',
              short_name: 'Plans',
              description: 'View Free, Plus, and Pro model access',
              url: '/plans',
              icons: [{src: '/icon-192.png', sizes: '192x192', type: 'image/png'}],
            },
          ],
        },
        workbox: {
          maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
          skipWaiting: true,
          clientsClaim: true,
          cleanupOutdatedCaches: true,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,jpg,woff,woff2,webmanifest}'],
          globIgnores: ['**/assets/aistudio/**', 'google*.html'],
          navigateFallbackDenylist: [
            /^\/api\//,
            /^\/@vite\//,
            /^\/src\//,
            /^\/manifest\.(webmanifest|json)$/,
            /^\/sw\.js$/,
            /^\/sitemap\.xml$/,
            /^\/robots\.txt$/,
            /^\/google[a-z0-9]+\.html$/i,
          ],
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: false,
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    // Pre-bundle pre-installed React hook libraries at boot so lazy discovery
    // with HMR disabled cannot split React across mismatched .vite/deps hashes.
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
