// Vite build config: React, aliases, API proxy, and PWA manifest, worker, and cache rules.

import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { fileURLToPath, URL } from 'node:url'
import { VitePWA } from 'vite-plugin-pwa'

function normalizeBase(value) {
  let base = String(value || '/').trim()
  if (!base.startsWith('/')) base = `/${base}`
  if (!base.endsWith('/')) base = `${base}/`
  return base.replace(/\/{2,}/g, '/')
}

export default defineConfig(() => {
  const appBase = normalizeBase(process.env.VITE_APP_BASE || '/')
  return {
    base: appBase,
    logLevel: 'error',
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    server: {
      proxy: {
        '/api': {
          target: process.env.VITE_DEV_API_TARGET || 'http://localhost:3000',
          changeOrigin: true,
        },
      },
    },
    plugins: [
      react(),
      VitePWA({
        registerType: 'autoUpdate',
        injectRegister: false,
        manifest: {
          id: appBase,
          name: 'vrtIQ — Lift Wait Times',
          short_name: 'vrtIQ',
          description: 'Live lift wait times, forecasts, and snow conditions for skiers and snowboarders.',
          categories: ['sports', 'travel', 'weather'],
          lang: 'en-US',
          orientation: 'any',
          start_url: appBase,
          scope: appBase,
          display: 'standalone',
          display_override: ['standalone', 'minimal-ui'],
          prefer_related_applications: false,
          theme_color: '#020617',
          background_color: '#F8FAFC',
          shortcuts: [
            { name: 'At a Glance', short_name: 'At a glance', url: appBase, icons: [{ src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' }] },
            { name: 'Lift Times', short_name: 'Lifts', url: `${appBase}lifts`, icons: [{ src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' }] },
            { name: 'Admin', short_name: 'Admin', url: `${appBase}admin`, icons: [{ src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' }] },
          ],
          icons: [
            { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
            { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest,woff2}'],
          // The 2 MB Kokoro worker loads only when a rider uses voice cues.
          // Admin needs a connection and carries the chart library, so neither
          // belongs in the public precache. Cache the worker on first request.
          globIgnores: ['assets/kokoroWorker-*.js', 'assets/Admin-*.js'],
          maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
          navigateFallback: `${appBase}index.html`,
          navigateFallbackDenylist: [/^\/api\//, /^\/health/, /\/voice(\/|$)/],
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          importScripts: ['notification-sw.js'],
          runtimeCaching: [
            {
              urlPattern: /\/assets\/kokoroWorker-.*\.js$/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'vrtiq-voice-assets-v1',
                expiration: { maxEntries: 4, maxAgeSeconds: 60 * 60 * 24 * 365 },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
            {
              // The offline Kokoro voice model, voices, and ONNX runtime are
              // large, so cache them the first time they are used instead of
              // on install. CacheFirst makes later cues work without a signal.
              urlPattern: /\/voice\/.*\.(?:onnx|wasm|mjs|json|bin)$/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'vrtiq-voice-assets-v1',
                expiration: { maxEntries: 32, maxAgeSeconds: 60 * 60 * 24 * 365 },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
          ],
        },
      }),
    ],
  }
})
