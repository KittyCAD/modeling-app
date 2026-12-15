# OpenCascade KCL executor

In the project shell, choose **Settings → Modeling → KCL engine → OpenCascade** and open a KCL document in Modeling. Orbit, pan and zoom use the Modeling camera and its configured mouse controls. Click a face to select it. The volume appears in cubic millimeters. With automatic rendering off, use the Render code command to evaluate edits. Select **Zoo** to return to the interactive Zoo scene.

OpenCascade runs locally in WebAssembly. ZDS evaluates the KCL and resolves imports from its project snapshot. The OpenCascade transport receives the resulting modeling commands, constructs a face from a single closed polygon or circle, and extrudes it along the sketch normal. The plugin exports one GLB mesh per solid with an indexed primitive for each cap or wall. The export converts Z-up millimeters to Y-up meters. Each primitive references a face in the Zoo B-rep extension, with the same UUID returned to the KCL evaluator. The shared local Modeling renderer uses those UUIDs for face picking. Edges, sketch regions, fillets, booleans, holes and Drawings require further backend support.

## Corpus bench

Build the usual ZDS KCL WASM package and point the integration test at a checkout of [kcl-corpus](https://github.com/KittyCAD/kcl-corpus).

```sh
KCL_CORPUS=/path/to/kcl-corpus npm run test:integration -- src/lib/openCascade/corpus.spec.ts
```

The bench opens the corpus box and cylinder through the editor service. It parses the exported GLB, resolves every face UUID against the KCL artifact graph, checks the profile, height and triangle orientation, and repeats the checks after an unsaved edit changes the height to one inch. The fixtures were verified at corpus revision `b5bb9f0`.
