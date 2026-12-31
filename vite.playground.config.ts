import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
/* eslint-disable no-restricted-imports -- The config loads before @src aliases are available. */
import { createCodexHost } from './src/lib/playground/codexHost'
import { playgroundCodex } from './src/lib/playground/devServer'
/* eslint-enable no-restricted-imports */

// This entry runs independently of the CAD engine and its generated WASM.
export default defineConfig({
  cacheDir: 'node_modules/.vite-playground',
  plugins: [
    playgroundCodex(createCodexHost),
    // Package the local preview so it can be opened directly from disk.
    {
      name: 'portable-playground',
      apply: 'build',
      transformIndexHtml: {
        order: 'post',
        handler(html, { bundle }) {
          if (!bundle) return html
          const path = '/fonts/inter/InterVariable.woff2'
          const font = readFileSync('public' + path).toString('base64')
          const logo = readFileSync('public/zoo-logo.svg').toString('base64')
          return html
            .replace(
              /<link rel="stylesheet"[^>]*href="\/([^"]+)"[^>]*>/g,
              (tag, href) => {
                const asset = bundle[href]
                if (asset?.type !== 'asset') return tag
                return (
                  '<style>' +
                  String(asset.source)
                    .replaceAll(
                      '/zoo-logo.svg',
                      'data:image/svg+xml;base64,' + logo
                    )
                    .replaceAll(path, 'data:font/woff2;base64,' + font) +
                  '</style>'
                )
              }
            )
            .replace(
              /<script type="module"[^>]*src="\/([^"]+)"><\/script>/g,
              (tag, path) => {
                const chunk = bundle[path]
                if (chunk?.type !== 'chunk') return tag
                return (
                  '<script type="module">' +
                  chunk.code.replace(/<\/script/gi, '<\\/script') +
                  '</script>'
                )
              }
            )
        },
      },
    },
  ],
  resolve: {
    alias: {
      '@src': fileURLToPath(new URL('./src', import.meta.url)),
      '@public': fileURLToPath(new URL('./public', import.meta.url)),
    },
  },
  esbuild: { jsx: 'automatic' },
  server: { host: '127.0.0.1', open: false },
  optimizeDeps: { entries: ['playground.html'] },
  build: {
    copyPublicDir: false,
    rollupOptions: { input: 'playground.html' },
    outDir: 'build/playground',
  },
})
