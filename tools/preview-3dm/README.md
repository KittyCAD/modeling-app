The browser worker uses this adapter to read binary 3DM archives and pass their trimmed faces to the Rust preview tessellator. Its build inputs are McNeel’s public OpenNURBS repository, the nlohmann/json single header and the Emscripten toolchain. CMake pins the source revision and header checksum.

From the modeling-app root, with Emscripten 4.0.21 activated:

```sh
emcmake cmake -S tools/preview-3dm -B /tmp/zds-3dm-reader -G 'Unix Makefiles' -DCMAKE_BUILD_TYPE=MinSizeRel
cmake --build /tmp/zds-3dm-reader --target reader --parallel
cp /tmp/zds-3dm-reader/reader.{mjs,wasm} public/preview-rhino/
```

Control points are converted to metres. Affine planes retain their UV basis so trims can extend beyond the nominal surface domain. When conversion changes the surface parameterization or a trim exceeds 4,096 control points, the reader sends a sampled UV polyline. It preserves span boundaries within the tessellator’s 16,384-point limit.

Keep dynamic execution disabled when rebuilding. Production allows WebAssembly compilation but blocks JavaScript generated from strings.
