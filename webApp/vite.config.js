import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { copyFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * Build identity (item 17): a stable identifier for THIS commit/release, not
 * a fresh value on every invocation. `Date.now()` here previously meant an
 * identical source tree produced completely different asset names on every
 * build — defeating long-term browser/CDN caching between deploys of
 * unchanged code, and forcing every open tab's one-shot reload check
 * (`__BUILD_TIME__` in App.jsx) to fire on a no-op redeploy. CI sets
 * `VITE_BUILD_ID` (or `GITHUB_SHA` is picked up automatically) to the git
 * commit SHA; local dev falls back to a fixed string so repeated `npm run
 * build`/`dev` runs of the same tree are byte-for-byte stable. Per-file
 * cache-busting is still primarily content hashes (`[hash]` below) — this ID
 * is only an extra, human-readable build marker, not the caching mechanism.
 */
const BUILD_ID = process.env.VITE_BUILD_ID || process.env.GITHUB_SHA || 'dev';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    react(),
    {
      name: 'offline-shell-snapshot',
      // Copy the final, hashed production HTML before VitePWA's closeBundle
      // precache scan. A separate URL keeps normal index/root requests out of
      // the precache route, so available deployments still win on the network.
      writeBundle(output) {
        copyFileSync(resolve(output.dir, 'index.html'), resolve(output.dir, 'offline-shell.html'));
      },
    },
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png', 'splash-*.png'],
      manifest: false, // use public/manifest.json
      workbox: {
        // Versioned offline snapshot only; normal HTML stays network-first.
        globPatterns: ['**/*.{js,css,ico,png,svg,woff2}', 'offline-shell.html'],
        // Keep HEIC converter out of the install precache (lazy-loaded on demand).
        // Self-hosted Inter: only the Latin subsets are precached; other scripts
        // are still served same-origin, fetched only when a page needs them
        // (unicode-range).
        globIgnores: ['**/heic2any*.js', '**/firebase-functions*.js', '**/inter-{cyrillic,greek,vietnamese}*'],
        // generateSW's NavigationRoute would serve precached HTML before the
        // runtime strategy. Use one network-first route with an error fallback.
        navigateFallback: null,
        runtimeCaching: [
          // Every route is same-origin only. Cross-origin Firebase/Google
          // traffic matches no route, so the browser fetches it directly: a
          // worker-made fetch is governed by the CSP connect-src served with
          // sw.js, which (correctly) does not list script hosts such as
          // apis.google.com — routing them here broke Google sign-in.
          {
            // Reserved hosting helpers/APIs stay network-only, including script
            // and style requests.
            urlPattern: ({ url }) =>
              url.origin === self.location.origin && /^\/(?:api|__)/.test(url.pathname),
            handler: 'NetworkOnly',
          },
          {
            // Hashed static assets
            urlPattern: ({ request, url }) =>
              url.origin === self.location.origin && (
                request.destination === 'script' ||
                request.destination === 'style' ||
                url.pathname.startsWith('/assets/')),
            handler: 'CacheFirst',
            options: {
              cacheName: 'tabak-assets',
              expiration: { maxEntries: 80, maxAgeSeconds: 60 * 60 * 24 * 30 },
            },
          },
          {
            // No runtime HTML cache: it could retain old asset references after
            // precache activation. Only a network failure uses the
            // revisioned snapshot; API/auth endpoints never receive that shell.
            urlPattern: ({ request, url }) =>
              request.mode === 'navigate' && url.origin === self.location.origin &&
              !/^\/(?:api|__)/.test(url.pathname),
            handler: 'NetworkOnly',
            options: {
              precacheFallback: { fallbackURL: '/offline-shell.html' },
            },
          },
        ],
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
  define: {
    __BUILD_TIME__: JSON.stringify(BUILD_ID),
  },
  build: {
    manifest: true,
    cssCodeSplit: true,
    rollupOptions: {
      output: {
        // Content hashes (`[hash]`) do cache-busting — identical code
        // always produces the same hash, ensuring stable long-term caching.
        entryFileNames: 'assets/[name]-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
        // Split heavy third-party libs out of the main entry chunk so they
        // download in parallel and cache independently of app code. Recharts
        // stays isolated so it only loads with the lazy History screen.
        //
        // Rolldown groups (not the legacy manualChunks callback): a group also
        // captures its modules' dependencies, so with manualChunks the clsx
        // that recharts shares with the app shell's cn() ended up in the
        // recharts chunk and the eager Common chunk preloaded all of recharts
        // (~108 kB gzip) on first paint. Higher priority claims a module first.
        codeSplitting: {
          groups: [
            { name: 'heic2any', test: /node_modules[\\/]heic2any/, priority: 100 },
            // Option-B callables only (trustedFinancial.js, dynamic import): kept
            // out of the always-loaded firebase chunk and out of the precache.
            // Listed after `firebase` in priority so the shared @firebase/* core
            // (app, component, util) stays in the eager firebase chunk.
            { name: 'firebase-functions', test: /node_modules[\\/](@firebase[\\/]functions|firebase[\\/]functions)[\\/]/, priority: 85 },
            { name: 'ui-utils', test: /node_modules[\\/](clsx|tailwind-merge)[\\/]/, priority: 80 },
            { name: 'firebase', test: /node_modules[\\/](firebase|@firebase)[\\/](?!functions[\\/])/, priority: 90 },
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 60 },
            { name: 'framer', test: /node_modules[\\/](framer-motion|motion-dom|motion-utils)[\\/]/, priority: 50 },
            { name: 'recharts', test: /node_modules[\\/](recharts|d3-[^\\/]+|victory-[^\\/]+)[\\/]/, priority: 40 },
            { name: 'vendor', test: /node_modules[\\/]/, priority: 10 },
          ],
        },
      }
    }
  }
})
