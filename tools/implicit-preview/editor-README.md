# Local ZDS editor benchmark

This opt-in runner opens a local OPFS project in the regular ZDS application. It dispatches one transaction to the same editor document for each text edit. The unchanged case invokes the view's normal Render action. The application owns the WASM interpreter cache, WebSocket, native Engine session, and loaded model. Command summaries and browser signals are observed from Playwright. The runner does not replace the modeling transport.

## Local services

Build and start the native Engine from the Engine checkout with its normal local SDK/runtime shell. Use a licensed HOOPS runtime, the normal GLB exporter and a geometry-only session. Provision the license through the local Engine launcher. Turn off external telemetry and relay endpoints for this run.

```sh
cargo build --locked --release --no-default-features --bin engine-api
env -u DEV -u OTEL_EXPORTER_OTLP_ENDPOINT -u STUNNER_AUTH_URL ZOO_ENV=Development \
  target/release/engine-api server --public-address 127.0.0.1:8092 \
  --metrics-address 127.0.0.1:8093 --geometry-only
```

Start a dedicated Vite process from modeling-app. The localhost token string is the application's local-development sentinel. The browser allows HTTP only to the specified local Vite origin and modeling WebSocket traffic only to the specified native Engine endpoint.

```sh
BROWSER=none VITE_ZOO_API_TOKEN=localhost VITE_ZOO_BASE_DOMAIN=localhost \
VITE_ZOO_API_BASE_URL=http://127.0.0.1:5190 \
VITE_KITTYCAD_WEBSOCKET_URL=ws://127.0.0.1:8092/ws/modeling/commands \
VITE_ZOOKEEPER_WEBSOCKET_URL=ws://127.0.0.1:5190/local-disabled \
VITE_ZOO_SITE_BASE_URL=http://127.0.0.1:5190 \
VITE_ZOO_SITE_APP_URL=http://127.0.0.1:5190 VITE_WASM_URL= \
node_modules/.bin/vite --host 127.0.0.1 --port 5190 --strictPort --bypass-lock
```

Run in fresh output directories. Generate the one-hole smoke input with the [existing Engine fixture command](README.md). The full run uses the frozen Phase 6B.1b KCL inputs. Chrome launches with normal pacing.

```sh
export CHROME_BIN=/run/current-system/sw/bin/google-chrome-stable
export ZDS_URL=http://127.0.0.1:5190
export EDITOR_ENGINE_WS=ws://127.0.0.1:8092/ws/modeling/commands
out=../implicit-results/phase-6b1b-editor
node tools/implicit-preview/editor.mjs "$out/smoke-radius"
EDITOR_WORKLOAD=full EDITOR_REPEATS=2 node tools/implicit-preview/editor.mjs "$out/native-paced"
```

After either run, validate the live native boundary exports and create the per-transition summary. The Python verifier uses NumPy and rhino3dm 8.17.0. Substitute `smoke-radius` below for the one-hole run.

```sh
python3 tools/implicit-preview/verify-editor-boundaries.py "$out/native-paced"
node tools/implicit-preview/editor-summary.mjs "$out/native-paced"
```

The cold measurement starts at navigation and includes app/editor setup. Warm measurements start at editor dispatch. A renderer settlement observation is separate from runtime completion and verified presentation. A preview qualifies only when the per-revision draw and presentation feedback match an image that passes the bore checks. Otherwise the presentation field is null. The same applies to selectable geometry when no matching model is installed. Screenshots and Rhino exports outside the timed window independently show partial previews and verify the native geometry. The command list retains direct and batched operations and counts SetKclVersion as a clear because the Engine removes the scene objects on this command.

The runner requires a matching selectable GLB at cold settlement and on both sides of each edit, including preparation edits. A changed generation must also have a matching successful GLB reply in the wire trace. For unlicensed diagnostics only, set `EDITOR_ALLOW_EXPORT_FAILURE=1`. Unchanged Render and comment revisions can retain the existing selectable model. They do not acquire a new selectable timing unless the generation changes.

Frame observation continues for 1.6 seconds after settlement on traced edits to allow a naturally scheduled draw. That window is excluded from settlement and selectable measurements. The selectable time is the first observation from a browser-side 25 ms check or the settlement check, whichever comes first. It measures readiness to select, separately from presentation. The trace counts renderer markers, compositor screenshots, draws and presentation feedback separately. A passing post-settlement PNG is a screenshot witness and never supplies a presentation timestamp.

The local wire recorder stores only known command types, request and batch member IDs, the batch response flag, response types, error codes and timestamps. It decodes ordinary and zstd-framed MessagePack replies in the Node harness and discards export payloads. The geometry witness is the separate untessellated Rhino export captured after timing.

## Experimental field session

Build the workspace Wasm package with the normal modeling-app build. Start a second copy of the local Vite command on a different port with `VITE_ZOO_IMPLICIT_FIELD=1` and set its app URLs to that port. Both copies can use the same local development, geometry-only Engine. Run browsers serially so that the Engine session and GPU are available to each run.

```sh
export ZDS_URL=http://127.0.0.1:5191
EDITOR_MODE=implicit node tools/implicit-preview/editor.mjs "$out/implicit-one"
EDITOR_MODE=implicit EDITOR_WORKLOAD=ten \
  EDITOR_INPUTS=../implicit-results/phase-6b1b-implicit-execution/inputs-10 \
  node tools/implicit-preview/editor.mjs "$out/implicit-ten"
EDITOR_MODE=implicit EDITOR_WORKLOAD=full \
  node tools/implicit-preview/editor.mjs "$out/implicit-hundred"
node tools/implicit-preview/editor-recovery.mjs "$out/implicit-recovery"
```

Repeat the same workloads against the native Vite copy without `EDITOR_MODE`. The field run requires zero native solid constructions and an unselectable, token-matched field. It saves the field payload for each screenshot instead of exporting a native boundary. The snapshot reply, renderer submission and compositor presentation are three separate observations. The recovery probe delays one field reply through a local Playwright route and observes the native fallback socket separately.

For a stalled successor viewport, run the recovery probe with
`RECOVERY_DIAGNOSTICS=1 RECOVERY_NATIVE_WAIT_MS=95000`. It records browser
heartbeat, adapter startup and sanitized CDP stack frames. Use this run to
diagnose fallback latency outside the normal-paced editor benchmark.

## Live selection timing

Run a third localhost Vite process with both `VITE_ZOO_IMPLICIT_FIELD=1` and
`VITE_ZOO_IMPLICIT_SELECTION=1` for `EDITOR_MODE=implicit-selectable`. The
geometry-only Engine session must advertise selection GLB support. Run field-only,
selectable field and native cases serially, with the same licensed Engine build,
Chrome flags, viewport, camera and fixture sources. Set `EDITOR_REPEATS` to the
same number in every mode. For the 100-hole model use `EDITOR_WORKLOAD=full` to
include append, delete and reuse controls, or `pair` to measure the first and last
radius edits alone. Use a fresh output directory for every run.

```sh
mode=implicit-selectable
out=../implicit-results/phase-6b2c
export EDITOR_REPEATS=2 EDITOR_MEASURE_CLICK=1
EDITOR_MODE=$mode node tools/implicit-preview/editor.mjs "$out/$mode-one"
EDITOR_MODE=$mode EDITOR_WORKLOAD=ten \
  EDITOR_INPUTS=../implicit-results/phase-6b1b-implicit-execution/inputs-10 \
  node tools/implicit-preview/editor.mjs "$out/$mode-ten"
EDITOR_MODE=$mode EDITOR_WORKLOAD=full \
  node tools/implicit-preview/editor.mjs "$out/$mode-hundred"
```

The selectable run requires a live field and matching selection GLB with zero
native solid constructions. A replacement socket fails the run and remains in
the saved evidence. The wire trace records raw GLB bytes and WebSocket payload
bytes. Request-to-reply includes worker queue, meshing, serialization, encoding
and localhost delivery. It is a round trip, and the worker build time is a
separate server clock. The selectable renderer exposes receipt, GLB parse and
installation marks. The native control observes the same GLTFLoader's parse
interval inside Playwright. Both modes observe the ordinary picker's readiness.
The optional real viewport click runs after the timed render, image checks and
boundary export. Its dispatch-to-face interval verifies picking. Its longer
edit-to-click time includes the deliberate harness delay.

A verified presentation sample still requires matched Chrome presentation
feedback and correct pixels. A trace screenshot event with correct pixels and a
correlated compositor draw are additional observations before that feedback.
The timed post-settlement PNG includes the trace tail, browser capture and IPC.
Set `EDITOR_TRACE_TAIL_MS` to observe later natural frames on a slow host. Use
the same tail in all three modes.
Use `EDITOR_PRESENTATION_TRACE=0` only as a separately labeled lightweight
control. It skips CDP tracing and the trace tail.

For a separate click diagnostic, set `EDITOR_PICK_DIAGNOSTICS=1` alongside
`EDITOR_MEASURE_CLICK=1`. It records pointer-up, picker promise completion and
selection arrival inside Playwright. The diagnostic wrapper is removed after
the click.

Alongside screenshots the selectable run saves both the field tape and the
selection GLB from that exact revision. Use the existing native Rhino checker
for native runs. The field and selection verifier checks plate and bore
dimensions, independent GLB cap membership, mesh topology, volume and any
clicked face ID. The summary groups accepted samples, reports missing clocks
as null and retains failed geometry and connection cases separately.

```sh
python3 "$out/verify-field-selection.py" "$out/implicit-selectable-one"
python3 tools/implicit-preview/verify-editor-boundaries.py "$out/native-one"
node tools/implicit-preview/selection-timing-summary.mjs \
  "$out/implicit-one" "$out/implicit-selectable-one" "$out/native-one" > "$out/summary.json"
```

## Live implicit sketch authoring

Use the same local selectable-field Vite and Engine as the timing run, with
the current modeling-app Wasm package. The authoring harness uses the ordinary
top-cap picker, **Start sketch on selection**, Circle tool and **Exit sketch**.
It checks the generated surviving cut-body `faceOf` reference and Circle
dimensions on both sides of a keyboard bore-radius edit. It also cancels a
Circle draft with Escape, checks a rim hit, and delays a real End acknowledgment
to test an external source edit during sketch entry. The final selection after
each committed edit must match its successful field result. All authoring steps
are expected to stay on one implicit connection and report zero native solid
constructions.

```sh
export CHROME_BIN=/run/current-system/sw/bin/google-chrome-stable
export ZDS_URL=http://127.0.0.1:15196
export EDITOR_ENGINE_WS=ws://127.0.0.1:18106/ws/modeling/commands
out=../implicit-results/phase-6b2b-authoring
EDITOR_AUTHOR_IMPLICIT=1 node tools/implicit-preview/select-editor.mjs "$out/implicit"
EDITOR_RIM_OPERATION=1 node tools/implicit-preview/select-editor.mjs "$out/rim-operation"
EDITOR_MODE=native ZDS_URL=http://127.0.0.1:15197 \
  node tools/implicit-preview/select-editor.mjs "$out/native"
EDITOR_REPLAY_GENERATED=1 EDITOR_FIXTURE="$out/implicit/edited-cap.kcl" \
  node tools/implicit-preview/select-editor.mjs "$out/implicit-reopen"
```

Each run writes screenshots, exact generated KCL and sanitized wire evidence in
its own directory. The optional reopen is a separate execution of the exact
source committed in the authoring run. Run it after the in-place authoring
checks to keep their single-connection assertion meaningful.
The separate rim-operation run records the actual two-face edge hit and tries
the normal Fillet dialog at 0.25 mm if the command and submission are available.

## Cold open diagnostics

`EDITOR_COLD_ONLY=1` opens the existing KCL seeded in a fresh local file
system, leaves the normal camera in place, and stops after the first picker
is ready. Add `EDITOR_COLD_TRACE=trace` for page and Node heartbeat gaps,
Chrome tasks and a compositor screencast. Set `EDITOR_DJPEG_BIN` if
`djpeg` is outside PATH. Compare traced and untraced runs; the screencast
can miss intermediate pixels. It does not report presentation feedback.

```sh
export CHROME_BIN=/run/current-system/sw/bin/google-chrome-stable
export ZDS_URL=http://127.0.0.1:15202
export EDITOR_ENGINE_WS=ws://127.0.0.1:18112/ws/modeling/commands
export EDITOR_COLD_ONLY=1
out=../implicit-results/phase-6b2-cold
node tools/implicit-preview/select-editor.mjs "$out/one-control-repeat"
EDITOR_COLD_TRACE=trace EDITOR_FIXTURE=../implicit-results/phase-6b2a/100-1/main.kcl \
  node tools/implicit-preview/select-editor.mjs "$out/hundred-trace-repeat"
python tools/implicit-preview/cold-open-summary.py "$out"
```

Run one browser at a time and use a new output directory for each run.
Use matching native-only app and Engine ports plus `EDITOR_MODE=native`
for the native control. `EDITOR_COLD_TRACE=gpu` additionally observes
JavaScript calls to WebGPU APIs. `EDITOR_COLD_CPU=1` captures a CPU
profile that can be summarized by passing the run directory to
`cold-open-profile.py`. These options add instrumentation overhead.

Keep default pacing as the baseline. The optional
`EDITOR_COLD_DISABLE_GPU_VSYNC=1` changes only the launched browser's GPU
vsync flag. `EDITOR_SHADER_CACHE` can point to a fresh directory for the
NVIDIA and Mesa driver-cache environment settings, followed by a run with
the same directory. The harness launches a fresh Chromium profile either
way. `EDITOR_COLD_GLB_DELAY_MS` delays only the initial selection reply
on the wire to test whether captured model pixels can precede picker
installation.

For targeted attribution, `EDITOR_COLD_SKIP_GIZMO_DRAW=1` suppresses the
orientation cube's WebGL draw, and `EDITOR_COLD_SKIP_PLANE_LABELS=1`
suppresses only default-plane label construction. These are separate
diagnostics that rewrite one local Vite module response for the launched
browser. The source files and native defaults stay in place.

## Rolling fillets in the regular editor

Start the geometry-only release Engine and the local implicit editor as above. For example, with Engine on 18286, start `node tools/implicit-preview/serve-desktop-timing.mjs 15286 18286 implicit`. With Chrome available, run from modeling-app in a second terminal. Choose a fresh output root.

```sh
export ZDS_URL=http://127.0.0.1:15286
export EDITOR_ENGINE_WS=ws://127.0.0.1:18286/ws/modeling/commands
out=target/rolling-editor
for file in ../engine/assets/tests/api/kcl/implicit/r[234]-*.kcl; do
  name=$(basename "$file" .kcl)
  EDITOR_ROLLING_FIELD="${name%%-*}" EDITOR_FIXTURE="$file" \
    node tools/implicit-preview/select-editor.mjs "$out/$name" || exit 1
done
```

Each case opens the original KCL, edits its radius with keyboard input and restores it. The runner checks the source text, the submitted revision, the blend operation and radius, the restored field nodes and zero native builds on one connection. It captures three screenshots and the field packets. These checks cover rendering and source editing. Keep `EDITOR_ROLLING_REPLAY=1` for the skew-cylinder test that additionally requires selectable geometry and verifies both tangent rails.
