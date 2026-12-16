The browser worker uses this adapter to read binary 3DM archives and pass their trimmed faces to the Rust preview tessellator. Its build inputs are McNeel’s public OpenNURBS repository, the nlohmann/json single header and the Emscripten toolchain. CMake pins the source revision and header checksum.

From the modeling-app root on macOS or Linux, run:

```sh
npm run build:preview-reader
```

The script installs the pinned Emscripten 4.0.21 SDK under the ignored build
directory. It uses CMake, make, Git and Python 3. Windows developers can run it
through WSL or unpack the `prepared-preview-reader` CI artifact into
`public/preview-rhino/`.

The GitHub build shares the generated JS and Wasm with desktop packaging and
tests. The web production build compiles them through the same script. Keep
`THIRD-PARTY-NOTICES.txt` with the assets and review the notices when updating
build inputs.

Control points are converted to metres. Affine planes retain their UV basis so trims can extend beyond the nominal surface domain. When conversion changes the surface parameterization or a trim exceeds 4,096 control points, the reader sends a sampled UV polyline. It preserves span boundaries within the tessellator’s 16,384-point limit.

Keep dynamic execution disabled when rebuilding. Production allows WebAssembly compilation but blocks JavaScript generated from strings.
