# OpenCascade KCL executor

In the project shell, choose **Settings → Modeling → KCL engine → OpenCascade** and open a KCL document in Modeling. Orbit, pan and zoom use the Modeling camera and its configured mouse controls. Click a face or edge to select it. Shift-click adds to the selection and Escape clears it. Solid volume appears in cubic millimeters. For a finished sketch, click a curve to select its segment or click inside a closed contour to select the region. With automatic rendering off, use the Render code command to evaluate edits. Select **Zoo** to return to the interactive Zoo scene.

OpenCascade runs locally in WebAssembly. ZDS evaluates the KCL and resolves imports from its project snapshot. The OpenCascade transport receives the resulting modeling commands, constructs a face from a single closed polygon or circle, and extrudes it along the sketch normal. The plugin exports one GLB mesh per solid with an indexed primitive for each cap or wall. The export converts Z-up millimeters to Y-up meters. Each primitive references a face in the Zoo B-rep extension, with the same UUID returned to the KCL evaluator. Faces share oriented edges through their boundary loops. An edge pick resolves to its two adjacent face UUIDs, and the viewport highlights the corresponding edge. A circular extrusion exports two closed rims. Fillets, booleans, extrusions with holes and Drawings require further backend support.

Visible finished sketches export their OpenCascade wire geometry in the GLB B-rep extension. Zoo’s sketch metadata associates each edge with its KCL segment and each valid closed loop with a region on the sketch plane. The local renderer draws open polylines, closed polygons and circles. Nested contours in the same sketch form distinct pickable regions. With two concentric circles, clicking between the circles selects the ring and clicking inside the smaller circle selects the disk. This works when the program ends at the sketch block. Touching or intersecting closed contours require further backend support.

## Corpus bench

Build the usual ZDS KCL WASM package and point the integration test at a checkout of [kcl-corpus](https://github.com/KittyCAD/kcl-corpus).

```sh
KCL_CORPUS=/path/to/kcl-corpus npm run test:integration -- src/lib/openCascade/corpus.spec.ts
```

The bench opens the corpus box and cylinder through the editor service. It parses the exported GLB, resolves face and edge UUIDs against the KCL artifact graph, checks the twelve box edges, both circular rims, the profile, height and triangle orientation, and repeats the checks after an unsaved edit changes the height to one inch. It also runs the sketch blocks without extrusion and checks the area of the selectable square and disk. The fixtures were verified at corpus revision `b5bb9f0`.
