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
        includeAssets: ['favicon.svg', 'favicon.ico', 'apple-touch-icon.png', 'pwa-192x192.png', 'pwa-512x512.png'],
        manifest: {
          id: appBase,
          name: 'vrtIQ — Lift Wait Times',
          short_name: 'vrtIQ',
          description: 'Live lift wait times, forecasts, and snow conditions for skiers and snowboarders.',
          categories: ['sports', 'travel', 'weather'],
          lang: 'en-US',
          orientation: 'portrait-primary',
          start_url: appBase,
          scope: appBase,
          theme_color: '#0F172A',
          background_color: '#F8FAFC',
          display: 'standalone',
          shortcuts: [
            { name: 'Lift Times', short_name: 'Lifts', url: appBase },
            { name: 'Glance View', short_name: 'Glance', url: `${appBase}glance` },
          ],
          icons: [
            { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
            { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest}'],
          navigateFallback: `${appBase}index.html`,
          navigateFallbackDenylist: [/^\/api\//, /^\/health/],
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          runtimeCaching: [
            {
              // The offline neural voice model and runtime are large, so cache
              // them the first time they are used instead of on install.
              urlPattern: /\/piper\/.*\.(?:onnx|wasm|data|mjs|json)$/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'vrtiq-piper-assets-v1',
                expiration: { maxEntries: 16, maxAgeSeconds: 60 * 60 * 24 * 365 },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
          ],
        },
      }),
    ],
  }
})
