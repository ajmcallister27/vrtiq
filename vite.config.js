import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { fileURLToPath, URL } from 'node:url'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  base: '/',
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
      includeAssets: ['favicon.svg', 'apple-touch-icon.png', 'pwa-192x192.png', 'pwa-512x512.png'],
      manifest: {
        id: '/',
        name: 'vrtIQ — Lift Wait Intelligence',
        short_name: 'vrtIQ',
        description: 'Free, pass-agnostic lift wait tracking, predictive forecasts, and hands-free routing.',
        categories: ['sports', 'travel', 'navigation', 'weather'],
        lang: 'en-US',
        orientation: 'portrait-primary',
        start_url: '/',
        scope: '/',
        theme_color: '#0F172A',
        background_color: '#F8FAFC',
        display: 'standalone',
        shortcuts: [
          { name: 'Lift Time Board', short_name: 'Board', url: '/' },
          { name: 'Glance View', short_name: 'Glance', url: '/glance' },
          { name: 'Mountain Simulator', short_name: 'Simulator', url: '/simulator' },
        ],
        icons: [
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest}'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
})
