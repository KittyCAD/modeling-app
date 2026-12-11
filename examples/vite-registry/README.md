# Vite registry prototype

Run `npm ci` and `npm run dev` in this directory. For the production build, run
`npm run build` and `npm run preview`, or serve `dist/` over HTTPS (localhost
works too) with these headers:

```text
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

Vite sets these headers for local development and preview. They allow Rolldown's
threaded WASM to use shared memory. The browser downloads the compiler only when
the extension is loaded.

## Writing an extension

The [workspace contract](src/workspace-contract.ts) exports the facet tokens for
the header and status bar. Each token determines what an extension can
contribute and what the shell reads. Extensions export a typed `activate`
function that receives those tokens and returns a factory. A factory declares
its dependencies by name. TypeScript infers the values passed into `create`
from the exports of those dependencies.

The registry shares each factory instance among its dependents. It publishes
both facets together after construction succeeds and disposes of factories
that are no longer needed. Vite discovers the static extensions under
`src/contributions/`.

Click **Load extension** to run the browser path. Rolldown reads
`public/live-extension/index.ts` and resolves its relative import of `labels.ts`.
The demo factory uses those labels through a declared dependency and
contributes to both facets. **Unload extension** withdraws both contributions
while keeping the canvas mounted.

`npm run check` type-checks the host and both extension paths, including the
compile-time contract tests. Rolldown strips types when it bundles the live
extension in the browser. The example ships as trusted source and runs in the
app's origin. A personal plugin installer would need a sandbox and a loader
scoped to the files the user installed.
