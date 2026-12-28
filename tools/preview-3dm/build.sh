#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/../.."
source_dir="$PWD/tools/preview-3dm"
build_dir="$source_dir/build"
sdk_dir="$build_dir/emsdk"
sdk_version=4.0.21
sdk_revision=b2436aafa7351ee1b581f15841f1b45ed716a279

if ! command -v cmake >/dev/null; then
  # Vercel's build image includes Python and make but may lack CMake.
  python3 -m venv "$build_dir/cmake"
  "$build_dir/cmake/bin/python" -m pip install --disable-pip-version-check cmake==3.31.10
  export PATH="$build_dir/cmake/bin:$PATH"
fi

if [[ ! -f "$sdk_dir/emsdk" ]] || [[ "$(git -C "$sdk_dir" rev-parse HEAD)" != "$sdk_revision" ]]; then
  git init "$sdk_dir"
  git -C "$sdk_dir" fetch --depth 1 https://github.com/emscripten-core/emsdk.git "$sdk_revision"
  git -C "$sdk_dir" checkout --detach "$sdk_revision"
fi

if [[ ! -f "$sdk_dir/.emscripten" ]] || [[ ! -f "$sdk_dir/.installed-$sdk_revision" ]]; then
  "$sdk_dir/emsdk" install "$sdk_version"
  "$sdk_dir/emsdk" activate "$sdk_version"
  touch "$sdk_dir/.installed-$sdk_revision"
fi

export EM_CONFIG="$sdk_dir/.emscripten"
export PATH="$sdk_dir/upstream/emscripten:$PATH"
emcmake cmake -S "$source_dir" -B "$build_dir/reader" -G 'Unix Makefiles' -DCMAKE_BUILD_TYPE=MinSizeRel
cmake --build "$build_dir/reader" --target reader --parallel "${CMAKE_BUILD_PARALLEL_LEVEL:-4}"
cp "$build_dir/reader/reader.mjs" "$build_dir/reader/reader.wasm" public/preview-rhino/
