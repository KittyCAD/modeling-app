# Browser-side implicit mesh comparison

This standalone experiment consumes the same implicit snapshot as the gallery. It
opens a local preview in Chrome. It does not open another editor or connect to
the engine. The gallery keeps its existing renderer.

Use the `cold.field.json` emitted by [the assembly editor harness](editor-README.md),
or the `field` string from an `implicit_snapshot_result` message with
`native_solids = 0`. Run these commands from the modeling-app root with the gallery
Vite server running. Set `CHROME_BIN` to the installed Chrome executable.

```sh
node tools/implicit-preview/mesh-comparison.mjs smoke - target/mesh-smoke
node tools/implicit-preview/mesh-comparison.mjs ray wheel.field.json target/wheel-ray
node tools/implicit-preview/mesh-comparison.mjs gpu wheel.field.json target/wheel-gpu 32 64
node tools/implicit-preview/mesh-comparison.mjs worker wheel.field.json target/wheel-hybrid 32
node tools/implicit-preview/mesh-comparison.mjs cpu wheel.field.json target/wheel-cpu 32
MESH_WEBGL=1 node tools/implicit-preview/mesh-comparison.mjs cpu wheel.field.json target/wheel-webgl 32
```

- `smoke` dispatches compute work, then draws the resulting triangle on the same WebGPU device.
- `ray` renders the production field proxies at the same viewport and camera.
- `gpu` samples the production field function and extracts triangles with WebGPU compute. The browser reads back the mesh for draw upload. Each rigid prototype is extracted once per resolution.
- `worker` runs the same GPU field sampler, then polygonizes on a CPU worker.
- `cpu` samples and polygonizes in a CPU worker. Its sampler covers the packed sweep and turn operations in the bearing and wheel fixtures. Set `MESH_WEBGL=1` to exercise the path without WebGPU.

The resolution is the number of cells along the longest axis of each field,
plus a padding cell at each end. The optional second resolution for `gpu` swaps
in a refined mesh on the same canvas after the first capture. It reuses the
field snapshot and camera. A coarse grid can miss thin features.

Each run writes `report.json` and captures the first frame. Mesh runs also record
three orbit draws. `firstScreenshotWallMs` includes browser messaging, renderer
initialization and screenshot overhead. `firstGpuCompleteMs` begins immediately
before field packing, after renderer initialization. Orbit timings end at queue
completion. These measurements are for an already available snapshot in an
isolated 480 × 360 viewport. They do not measure engine execution, network
latency, editor startup or sustained frame rate.
