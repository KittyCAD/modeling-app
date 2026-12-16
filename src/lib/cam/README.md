# Facing preview

Open a STEP or KCL file in a CAM Area and choose **Facing**. When CAM starts, the web or Electron dev server supplies the private planner automatically. The browser fetches it from the local app origin. No upload or file selection is needed.

The dev server reads `~/.local/share/zds-cam/target/wasm32-unknown-unknown/release/cam_preview.wasm` by default. To use another trusted build, set `ZDS_CAM_PLANNER` in the server process environment before starting ZDS. It accepts an absolute file path or a direct HTTPS URL to the WASM artifact, including a temporary signed URL. Keep credentials out of the repo. The server does not follow redirects. The endpoint only accepts same-origin requests on loopback and is excluded from production builds. No private build is distributed with the repo.

Pick a flat face or open [facing.kcl](./facing.kcl) to try an authored operation. All three fields accept KCL expressions. Try `[1, 2 - 2, 0]` for direction, `0.25in * 2` for diameter and `70 / 2` for stepover. Bare diameters use millimetres and stepover uses a unitless percentage. KCL files can reference variables from the displayed model. STEP files evaluate expressions locally without an engine connection.

The passes update as you edit. Choose **Done** to hide the dialog while scrubbing **Time**, then **Edit facing** to reopen it. These edits affect only the preview. The preview assumes constant speed along the path. It covers a rectangle around the face, including any holes or concavities. It does not simulate collisions or produce machine instructions.

## Debug a planner build

Choose **Inspect** and pick a flat face. The inspector shows the current move's target in the planner's local XY frame, the distance traveled along the preview, and the time spent calling the planner and reading its output. The timer excludes KCL evaluation and rendering. Use **Bounds** to see the projected rectangle in purple, **Endpoints** to mark raw move targets in green, and **Cutter** to hide the tool. These options belong to the mounted CAM view.

1. Choose **Run again** to keep the current raw moves as a baseline and rerun the installed planner. The comparison checks move kinds and coordinates exactly, including repeated endpoints.
2. Rebuild the WASM or update the artifact at the configured URL, then choose **Reload planner**. All open CAM views share the loaded build. A failed reload keeps the previous build in memory. With the same width, height, diameter and stepover, the inspector reports the first differing move. Changing the inputs hides the comparison. Closing Facing clears the baseline.
3. Choose **Copy case** for JSON containing the interface name, units, four numeric inputs and ordered raw moves. This includes part dimensions. It omits the model, source, file paths and WASM. Stepover is a fraction in this data.

Focus the CAM viewport and search for **CAM** in the command palette, or press these keys in sequence. The bindings can be changed in Keybindings.

| Keys | Action |
| --- | --- |
| G F | Toggle Facing |
| G I | Toggle the inspector |
| G P / G N | Step to the previous or next move endpoint |
| G R | Run the planner again |
| G B / G E | Toggle bounds or endpoints |

## Viewport

CAM and KCL Modeling share the CAD viewport, camera shortcuts, view menu, gizmo, and toolbar presentation. STEP files open locally through OpenCascade. The local renderer draws their face triangles, highlights selections, and picks faces without starting an engine connection. KCL files still need an engine session to execute and export geometry.

## Execution

KCL records the face UUID and motion on the operation. The CAM Area resolves that UUID against a glTF export from the same execution because the STEP export loses face identity. For manual selection, the STEP reader maps the clicked triangle to its face. Both paths supply the same planar geometry to the CAM executor.

## Planner interface

The standalone WebAssembly module takes no imports and exports memory as `memory`. All distances are in millimetres.

- `facing_v1(width, height, diameter, stepover) -> i32` takes four f64 values. Stepover is a fraction in (0, 1]. The result is the move count.
- `moves_v1() -> i32` returns the byte offset of an array of f64 triples, valid until the next call. Each triple contains a move code and the endpoint X and Y. The first move sets the starting point (0). Subsequent moves are lines (1), clockwise semicircles (2) or counterclockwise semicircles (3).

The executor sets the local origin at the lower corner of the projected bounds. Positive Y follows the input direction projected onto the face. Positive Z follows the face normal.
