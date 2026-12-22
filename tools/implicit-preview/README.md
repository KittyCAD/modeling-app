# Ray-marched KCL fixture viewer

This isolated Vite page mounts Zoo Design Studio's real WebGPU LocalRenderer with a fixture host. The camera, lighting, depth setup, scheduling and preview replacement are shared with the local viewport. The editor and the modeling connection do not run here. The page is outside the application entrypoint. It accesses renderer internals for this experiment, so keep the adapter in sync with LocalRenderer.

From the sibling Engine checkout in its normal build environment, run

```sh
cargo build --locked --release --no-default-features --example implicit
target/release/examples/implicit 0 --preview --out ../modeling-app/target/implicit-fixtures
```

In modeling-app with locked dependencies and KCL Wasm installed, run

```sh
npm run build:display-tessellation
npm run build:preview-reader
npm run start
```

Open [/implicit-preview.html?case=stopped](http://127.0.0.1:3000/implicit-preview.html?case=stopped) on a WebGPU machine. Use `mode=native` for the matching 3dm worker preview. The default is the field. Add `&top` or `&perspective` to change camera. Available names are one, edit, ten, hundred, hundred-edit, angled and stopped.

For screenshots, difference images and a JSON timing report, run

```sh
node tools/implicit-preview/capture.mjs target/implicit-report 30
```

Set ZDS_URL for a different Vite origin and CHROME_BIN for an installed Chrome executable. UNPACED=1 disables Chrome's frame limit and GPU vsync for diagnostic runs. Record those separately. Use zero iterations to run just the image checks. The comparison takes both paths through the same 1000 × 740 viewport with SSAO and planes off. It alternates two actual KCL revisions, measures from available bytes to renderer submission and GPU queue completion, then measures sequential orbit frames. Screenshots are separate. The first sample includes first use of the respective preview path in an initialized renderer. This excludes app startup, KCL execution, network, presentation and selectable GLB loading.

The shader accepts one extrusion followed by a linear sequence of cuts or unions. A stopped fillet is the solved replacement sweep plus its covering wall. One row stores the local frame and up to eleven lines or single-quadrant arcs, or a circular profile. Consecutive circular cuts with identical frames and signed lengths can share a row. Field units are mm. The proxy is in glTF metres. Exhausted rays turn magenta. The harness checks for these pixels, compares foreground masks, and probes through-hole centres, surrounding material and the radius change in top views. The mask threshold is specific to this camera and light theme. Inspect shading, transitions and close-ups separately.

The offline fixture viewer has no live field protocol or face picking. The normal ZDS route still uses native geometry. Do not treat fixture timings as edit-to-screen latency.

## Local gallery on another machine

Use the matching Engine and modeling-app spike branches and the normal Engine
SDK and local license setup. Build Engine with
`cargo build --locked --release --no-default-features --bin engine-api`.
Start it from the Engine checkout so it can load its assets. For the stock wheel
and cooler, launch with `ZOO_ENV=Development` and
`ZOO_EXPERIMENT_PROFILE_PATTERN=1`.

```sh
target/release/engine-api server --public-address 127.0.0.1:18471 \
  --metrics-address 127.0.0.1:18473 --geometry-only
```

Use an installed KCL Wasm package or build the app's Wasm and preview assets
following [the development setup](../../CONTRIBUTING.md). Run from modeling-app
with its locked Node dependencies installed:

```sh
ZDS_GALLERY_PORT=15471 ZDS_GALLERY_ENGINE_PORT=18471 node tools/implicit-preview/serve-gallery.mjs
```

Open [/demo](http://127.0.0.1:15471/demo) in a WebGPU-capable browser. This setup
runs the progressive implicit preview and selector without native replay.

## Background native view in the local gallery (P6A)

For the native handoff, start a second geometry-only Engine from the Engine
checkout. Use public port 18472 and a separate metrics port, then launch the
gallery with both modeling ports.

```sh
ZDS_GALLERY_PORT=15471 ZDS_GALLERY_ENGINE_PORT=18471 \
  ZDS_GALLERY_BACKGROUND_ENGINE_PORT=18472 node tools/implicit-preview/serve-gallery.mjs
```

Open [/demo](http://127.0.0.1:15471/demo) and select implicit execution. After
the first progressive frame, ZDS runs the same pinned KCL and imports on the
second Engine and requests a native GLB. The progressive model keeps refining
while those requests run. When the current native result arrives, the same
camera displays a read-only view. **Show editable preview** returns to implicit
picking. A new execution discards the view and any in-flight native replay.
Native errors appear in the viewport with expandable details. The native
command connection, picker and artifacts still need a scene-owner handoff
before the native result can support editing or export in this mode. Omit
`ZDS_GALLERY_BACKGROUND_ENGINE_PORT` to run the gallery with preview only.

Set `ZDS_GALLERY_EDITABLE_NATIVE=1` with the background port to test an
editable handoff. ZDS stages a second local viewport and mounts it as the
active scene only after the matching GLB and native picker are installed.
The outgoing preview fades over the native view when reduced motion is off.
The **B-rep (handoff)** indicator means that subsequent edits use the same
live native session. Choose **Implicit** to start a fresh preview.

## Wheel outline timing

Use the same gallery server and two local geometry-only Engine processes.
The baseline Engine is the full-revolution outline commit 041f59764. The
candidate is the axial trim outline commit cd9efcd00. Build and freeze each
binary in its usual SDK environment. Start both with the same settings and
different modeling and metrics ports. Leave native handoff off for this test.

From modeling-app, run against the same Vite origin for both engines. Pass
the baseline and candidate modeling ports in that order:

~~~sh
ZDS_URL=http://127.0.0.1:15494 CHROME_BIN=/path/to/chrome \
  node tools/implicit-preview/outline-timing.mjs target/wheel-outlines 18499 18503 3
~~~

Each pair alternates launch order and opens the same stock project in fresh
browser contexts. The report records the rendered-frame and picker milestones,
GLB build time and bytes, and a fixed orbit sequence after refinement. Frame
verification uses dark outline witnesses and a wheel silhouette from Chrome
screencast images. A missing pixel observation is null. The lighter
`PIXELS=0` control skips screencasting. Use `UNPACED=1` for the Linux/NVIDIA
pacing diagnostic as a separate cohort.

## Live single-file KCL experiment (6B.1a)

Use the same Vite server and KCL sources as above. Start a fresh output directory for each run. On Unix, point IMPLICIT_ENGINE at the release example (or a local wrapper that sets up its required library environment). The runner starts the example with `--preview-worker`. Set CHROME_BIN and ZDS_URL as above if required.

```sh
export IMPLICIT_ENGINE=../engine/target/release/examples/implicit
node tools/implicit-preview/live.mjs target/live-paced 30
node tools/implicit-preview/summarize.mjs target/live-paced
CONTROLS=1 node tools/implicit-preview/live.mjs target/live-controls 0
UNPACED=1 node tools/implicit-preview/live.mjs target/live-diagnostic 4
node tools/implicit-preview/summarize.mjs target/live-diagnostic
# Repeat long enough to expose a change in pacing after several edits.
MODES=field node tools/implicit-preview/live.mjs target/repeat 16
UNPACED=1 MODES=field node tools/implicit-preview/live.mjs target/repeat-unpaced 16
```

The live page uses a small editable source control and the ZDS viewport. Only the local runner supplies its Playwright binding. It reads KCL from the fixture directory, changes the actual source string, and passes it to the same queue as manual input. The browser never requests a precomputed model. The Engine process stays warm while each request resets its KCL cache and scene and executes a complete program. No server port or production protocol is added. Only use trusted local KCL and the local development server.

Requests travel serially on a private Unix socket. Each request is one JSON line capped at 256 KiB. Each result has a JSON header and a byte count followed by a field snapshot or zstd-compressed 3dm. Errors carry no geometry. Malformed framing terminates the worker. The browser receives base64 over the automation binding. The implicit route rejects any native solid construction. Both routes use the same Engine example, camera, viewport and source edits. The harness retains the last good frame on failure, disables selection, and coalesces edits while the worker is busy. The controls check invalid KCL, the next valid edit, rapid supersession, direct textarea input, 1 and 10 holes, an angled bore and the stopped fillet.

The main run records the first 100-hole execution separately for each fresh viewport. Warm edits alternate between radius 1 mm and 1.45 or 1.55 mm. The first 16 of 30 modify the first cutter, the remaining 14 modify the last. The timer begins immediately before mutating the source control. It excludes startup, loading the KCL text from disk, and the automation call that initiates the edit. It includes scheduling, the browser-to-worker round trip, KCL execution, serialization, decoding, GPU rendering and Chrome presentation. No editor debounce, real network, cached Wasm interpreter or concurrent final GLB is included. Both paths request a single complete result.

The primary measurement pairs a Chrome DrawFrame sequence with its trace screenshot and AnimationFrame::Presentation feedback. The thumbnail must contain all expected bores with the requested end-hole radius class. A full-resolution capture outside the timing interval independently checks material at the centres, rims and surrounding walls. The normal report includes the browser's own frame pacing. UNPACED disables GPU vsync and Chrome's frame limit as a diagnostic only. Presentation feedback is a browser measurement, with trace overhead and no physical screen sensor. Missing feedback is recorded as null and excluded from presentation quantiles. Inspect the sample counts. Never substitute the asynchronous WebGPU queue callback for presentation.

The runner writes matching KCL, screenshots, traced frames, raw rows and a report. The summarizer verifies paired foreground masks, computes nearest-rank p50/p95 for each stage and separates first and last cutter timings. Worker durations come from its monotonic clock. Browser intervals use the page clock or paired Chrome trace marks. Binding time is an estimate obtained by subtracting the Node socket round trip from the browser request interval.

The standalone protocol regression test uses Node 24 and the same release executable.

```sh
node --test tools/implicit-preview/worker.test.mjs
```

## 6B.1b pacing diagnostics

Run Chrome conditions sequentially. The default live benchmark retains normal frame pacing, per-edit tracing, and full-resolution pixel checks.

```sh
export MODES=field PACING_MONITOR=1
node tools/implicit-preview/live.mjs target/pacing/paced 16
PACING_DISABLE=frame-limit node tools/implicit-preview/live.mjs target/pacing/frame-limit 16
PACING_DISABLE=gpu-vsync node tools/implicit-preview/live.mjs target/pacing/gpu-vsync 16
PACING_DISABLE=frame-limit,gpu-vsync node tools/implicit-preview/live.mjs target/pacing/both 16
PACING_TRACE=off node tools/implicit-preview/live.mjs target/pacing/lightweight 16
PACING_CAPTURE=trace-only node tools/implicit-preview/live.mjs target/pacing/trace-only 16
PACING_INITIAL_WAIT_MS=16000 node tools/implicit-preview/live.mjs target/pacing/initial-wait 4
node tools/implicit-preview/pacing-control.mjs target/pacing/dom-static.json
PACING_DOM_PAINT=1 node tools/implicit-preview/pacing-control.mjs target/pacing/dom-paint.json
PACING_DOM_PAINT=1 PACING_DISABLE=gpu-vsync node tools/implicit-preview/pacing-control.mjs target/pacing/dom-paint-vsync.json
node tools/implicit-preview/pacing-report.mjs target/pacing
```

The monitor records callbacks the fixture already requests, plus document focus and visibility. The lightweight run retains the full-resolution screenshot and pixel assertions but has no compositor presentation measurement. Its screenshot-receipt timing is a proxy. The trace-only run verifies each trace thumbnail and omits the separate CDP capture. The DOM controls omit Engine, WebGPU and tracing. Flag overrides apply only to the launched browser process and produce diagnostic measurements.

### Full-turn samples

From modeling-app with the Engine runtime environment and current release example, use the same Vite server and Chrome configuration as the fixture viewer.

```sh
node tools/implicit-preview/revolve.mjs ../kcl-corpus/corpus/modeling-app-samples
node tools/implicit-preview/capture.mjs tmp/revolve 0 --revolve
```

The worker loads four original KCL files. The GPU receives a standalone meridian of up to 64 monotone pieces and an axis. The shader evaluates the profile at the radius and axial height. The Engine excludes collapsed axis segments and splits arcs only for display. These fixtures have no selection or editor integration.

The top-view bike hub washer exceeded the 1% silhouette gate on the first run. The capture retains the failure and writes both masks' deviations from the original sample's nominal radii in `report.json`, ordered native then field. The annulus diagnostic assumes the original dimensions, 36 mm orthographic view height and near-axial camera.

## Skew cylinder rolling fillet

Use the release implicit example and the Engine environment described above. Pass the skew replay folder produced by Engine's `examples/implicit/rolling_supports.py`. The script checks the exact KCL, runs sharp, R2 and R1 revisions through the implicit worker and probes the packed WebGPU field against the Rust evaluator. Use the local Vite URL and Chrome executable for this checkout.

```sh
node tools/implicit-preview/rolling-preview.mjs "$out/skew/implicit"
```

Open `/implicit-preview.html?case=skew` on that server. Use `case=skew-sharp` or `case=skew-edit` for the corresponding controls and append `&detail` for the same close-up camera.

For real editor execution, use the implicit selection setup in [the editor guide](editor-README.md) with a rebuilt Engine server. This test waits for matching field and selection revisions, edits KCL from R2 to R1 and back, then checks real viewport clicks on the blend and each tangent rail at every revision. Use a server built with the skew selection exporter.

```sh
EDITOR_FIXTURE=../engine/assets/tests/api/kcl/implicit/05c-skew-union.kcl \
EDITOR_ROLLING_REPLAY=1 node tools/implicit-preview/select-editor.mjs "$out/live-skew"
```


For tilted and stopped bores, pass the implicit replay directories created by
the Engine rolling support and stopped bore scripts to the GPU probe runner.
Each directory must contain the matching KCL, job and result.

```sh
node tools/implicit-preview/rolling-bore.mjs "$out/supports/bore/implicit" "$out/stops/wall-2-r2/implicit"
```

Use `?case=rolling-bore` or `?case=rolling-stop&detail` on the preview page
with those generated field fixtures. The clipped bore preview has no selection mesh.

### Flat-bladed impeller

With the same local field server and editor environment, run
`node tools/implicit-preview/editor-assembly.mjs flat-bladed-impeller "$out/impeller"`.
The replay loads the shipped sample, changes four blades to five and checks
every blade, the bore, the hub and the plate in top view. For perspective
views, copy `cold.field.json` and `edit.field.json` from the run to
`target/implicit-fixtures/impeller-cold.json` and `impeller-edit.json`.
Open `/implicit-preview.html?case=impeller-cold&perspective` or use
`case=impeller-edit` with the same camera.

## Local ZooKeeper screenshot replay

Use a running local Vite server and the release Engine example in its build
environment. The runner requires Chrome and `djpeg` on PATH or their paths
in `CHROME_BIN` and `EDITOR_DJPEG_BIN`. From the modeling-app directory run

```sh
export IMPLICIT_ENGINE="$PWD/../engine/target/release/examples/implicit"
export ZDS_URL=http://127.0.0.1:15202
export KEEPER_VIEW_SIZE=512
out="$(mktemp -d)"
"$IMPLICIT_ENGINE" --selection --out "$out/fixtures"
export KEEPER_FIXTURE="$out/fixtures/100-1/main.kcl"
node tools/implicit-preview/keeper-replay.mjs "$out/replay" 3
```

The controlled edit uses the generated 100-hole source and its single-hole
prefix. Inspect the adapter in the report before comparing timings.
This local adapter compares field rendering with tessellated native 3dm
in Chromium. It does not run a production ZooKeeper conversation, evaluate
physical properties or reproduce the deployed snapshot service.

### R2 and R4 live radius edits

Start the fixture Vite server above. Use a matching release Engine example. If its library environment conflicts with Chrome, set `IMPLICIT_ENGINE` to a wrapper that enters the Engine environment before launching the example with the supplied arguments.

```sh
node tools/implicit-preview/rolling-joins.mjs
node tools/implicit-preview/rolling-joins.mjs target/rolling-live
```

The first command writes field fixtures from the original Engine KCL. Open `/implicit-preview.html?case=r2&detail`, `?case=r2-intersect` or `?case=r4`. The second command also uses the live KCL binding to change the radius and revert it in each viewport. It requires a changed image, an exact pixel match after reverting and zero native solids. Set `ZDS_URL` and `CHROME_BIN` if required. This harness exercises LocalRenderer without the full editor or picking.

For numerical checks append two directories after the screenshot directory. Pass the outputs of Engine's `examples/implicit/rolling_solid.py` and `examples/implicit/rolling_corner.py`, in that order. The runner evaluates the actual WGSL against Engine replay values for the union, intersection and three-edge corner. The absolute error threshold is 0.0001 mm.
