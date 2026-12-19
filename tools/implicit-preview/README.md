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

This experiment has no live field protocol or face picking. The normal ZDS route still uses native geometry. Do not treat fixture timings as edit-to-screen latency.
