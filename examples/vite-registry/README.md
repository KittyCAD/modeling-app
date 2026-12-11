# Vite registry prototype

Run `npm ci` and `npm run dev` in this directory. For the production build, run
`npm run build` and `npm run preview`, or serve `dist/` over HTTPS (localhost works too) with these headers:

```text
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

The headers allow Rolldown's threaded WASM to use shared memory. Vite sets
them for local development and preview. The browser downloads the compiler
only when the extension is loaded.

The header and status bar each read a facet. Ordinary JavaScript modules export
`headerItems` and `statusItems` arrays. The Vite plugin discovers static
contributions under `src/contributions/` and includes them in the build.

Click **Load extension** to run the browser path. Rolldown's WASM build reads
`public/live-extension/index.js`, resolves its relative import of `labels.js`,
and builds the module in the browser. The app publishes its two contributions
together. **Unload extension** withdraws them. Both actions keep the canvas
mounted and work in the built app with static hosting.

The live example ships with the app as trusted source. The prototype evaluates
its output in the app's origin. A personal plugin installer would need a sandbox
and a loader scoped to the files the user installed.
