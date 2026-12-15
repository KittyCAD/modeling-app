# OpenCascade KCL executor

In the project shell, choose **Settings → Modeling → KCL engine → OpenCascade** and open a KCL document in Modeling. The view reports the solid's volume in cubic millimeters. With automatic rendering off, use the Render code command to evaluate edits. Select **Zoo** to return to the interactive Zoo scene.

OpenCascade runs locally in WebAssembly. ZDS evaluates the KCL and resolves imports from its project snapshot. The OpenCascade transport receives the resulting modeling commands, constructs a face from a single closed polygon or circle, and extrudes it along the sketch normal. It currently measures one solid. Fillets, booleans, holes, topology selection and Drawings require further backend support.

## Corpus bench

Build the usual ZDS KCL WASM package and point the integration test at a checkout of [kcl-corpus](https://github.com/KittyCAD/kcl-corpus).

```sh
KCL_CORPUS=/path/to/kcl-corpus npm run test:integration -- src/lib/openCascade/corpus.spec.ts
```

The bench opens the corpus box and cylinder through the editor service. It checks each volume against the dimensions in the sample, changes the extrusion height to one inch in the editor, and checks the volume again. The fixtures were verified at corpus revision `b5bb9f0`.
