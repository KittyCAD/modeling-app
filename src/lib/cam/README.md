# Facing preview

Open a STEP or KCL file in a CAM Area. Choose **Facing**, then **Load planner (.wasm)** and select a trusted planner. The app keeps the module in origin-private storage and loads it on subsequent starts. Each browser profile and app origin needs its own installation. The project contains no planner binary.

Pick a flat face or open [facing.kcl](./facing.kcl) to try an authored operation. All three fields accept KCL expressions. Try `[1, 2 - 2, 0]` for direction, `0.25in * 2` for diameter and `70 / 2` for stepover. Bare diameters use millimetres and stepover uses a unitless percentage. KCL files can reference variables from the displayed model. STEP files evaluate expressions locally without an engine connection.

The passes update as you edit. Choose **Done** to hide the dialog while scrubbing **Time**, then **Edit facing** to reopen it. These edits affect only the preview. The preview assumes constant speed along the path. It covers a rectangle around the face, including any holes or concavities. It does not simulate collisions or produce machine instructions.

## Viewport

CAM and KCL Modeling share the CAD viewport, camera shortcuts, view menu, gizmo, and toolbar presentation. STEP files open locally through OpenCascade. The local renderer draws their face triangles, highlights selections, and picks faces without starting an engine connection. KCL files still need an engine session to execute and export geometry.

## Execution

KCL records the face UUID and motion on the operation. The CAM Area resolves that UUID against a glTF export from the same execution because the STEP export loses face identity. For manual selection, the STEP reader maps the clicked triangle to its face. Both paths supply the same planar geometry to the CAM executor.

## Planner interface

The standalone WebAssembly module takes no imports and exports memory as `memory`. All distances are in millimetres.

- `facing_v1(width, height, diameter, stepover) -> i32` takes four f64 values. Stepover is a fraction in (0, 1]. The result is the move count.
- `moves_v1() -> i32` returns the byte offset of an array of f64 triples, valid until the next call. Each triple contains a move code and the endpoint X and Y. The first move sets the starting point (0). Subsequent moves are lines (1), clockwise semicircles (2) or counterclockwise semicircles (3).

The executor sets the local origin at the lower corner of the projected bounds. Positive Y follows the input direction projected onto the face. Positive Z follows the face normal.
