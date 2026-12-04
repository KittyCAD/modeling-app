# Keeping open tabs on their deployment

The web build pins asset requests to the Vercel deployment that produced the page. A tab opened before a deployment can still load its JavaScript, styles, workers, and WASM afterward. A newly opened tab uses the new deployment. Neither tab reloads automatically, so unsaved documents and undo history remain in memory.

## Vercel setup

Enable [Skew Protection](https://vercel.com/docs/skew-protection) for the Vercel project and expose system environment variables to builds. The build requires `VERCEL_SKEW_PROTECTION_ENABLED=1` and `VERCEL_DEPLOYMENT_ID`; it fails if either is missing on Vercel. Local builds and desktop builds do not use pinning.

Choose a Skew Protection maximum age and deployment retention period that cover the supported lifetime of an open tab. Requests cannot retrieve a deployment after its protection expires or its files are deleted. Pinning also does not bypass authentication or recover from network failures. Keeping old deployment assets available is the part of this policy that must be configured in Vercel.

## Build behavior

`vite.deployment-pinning.mts` adds the deployment ID as the `dpl` query parameter to asset references after Vite has assembled its output. This includes imports between chunks, CSS preloads, workers, public stylesheets, and literal public asset URLs such as the WASM URL. External URLs, application routes, and API requests are left alone. URLs constructed dynamically from fragments need explicit treatment when introduced; the build cannot infer them.

Each request carries its deployment ID. Pinning does not depend on a shared cookie that a newer tab could replace. Chunk hashes also include the deployment ID, so changed build output does not reuse an immutable URL from an older deployment. Source maps are updated with the rewritten URLs.

Vite's preload helper checks CSS URLs by pathname, so the query parameter does not turn a stylesheet preload into a JavaScript preload. The build fails if a Vite upgrade changes the helper in a way the plugin no longer recognizes.

## Testing across deployments

Run `npm run test:deployment-pinning` with Node 24 and Playwright Chromium installed. This builds a small production fixture twice and serves both builds behind one local address. The fixture uses the application's document and undo-history implementation; it needs no engine connection or generated Rust artifacts.

The browser test edits a document in deployment A, publishes B, opens B in a second tab, and then loads a previously unused feature in each tab. It checks deployment-specific JavaScript, CSS, worker, and WASM results, along with the old tab's unsaved text, cursor selection, and undo history. A control case without pinning reproduces the missing-chunk failure. The local server models Vercel's documented `dpl` routing; it does not verify the project's dashboard settings.

For a deployment smoke test, keep a tab open with an unsaved edit, deploy a new build, then open a second tab. Open a feature that the first tab has not loaded yet in both tabs. Asset requests should carry each tab's original deployment ID, and the unsaved edit should remain intact.
