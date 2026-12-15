# OpenCascade KCL executor

In the project shell, choose **Settings → Modeling → KCL engine → OpenCascade** and open a KCL document in Modeling. Drag to orbit the solid, scroll to zoom, or right-drag to pan. The volume appears in cubic millimeters. With automatic rendering off, use the Render code command to evaluate edits. Select **Zoo** to return to the interactive Zoo scene.

OpenCascade runs locally in WebAssembly. ZDS evaluates the KCL and resolves imports from its project snapshot. The OpenCascade transport receives the resulting modeling commands, constructs a face from a single closed polygon or circle, and extrudes it along the sketch normal. It tessellates that solid into indexed triangles with normals for each face. The viewport uses millimeters and a Z-up camera. Fillets, booleans, holes, topology selection and Drawings require further backend support.

## Corpus bench

Build the usual ZDS KCL WASM package and point the integration test at a checkout of [kcl-corpus](https://github.com/KittyCAD/kcl-corpus).

```sh
KCL_CORPUS=/path/to/kcl-corpus npm run test:integration -- src/lib/openCascade/corpus.spec.ts
```

The bench opens the corpus box and cylinder through the editor service. It checks the geometry sent to the viewport against each profile and extrusion height, verifies triangle orientation, and repeats the checks after an unsaved edit changes the height to one inch. The fixtures were verified at corpus revision `b5bb9f0`.
