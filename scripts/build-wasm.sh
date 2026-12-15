#!/usr/bin/env bash
set -euo pipefail

if [ "${KCL_WASM_PUBLISH:-}" = "1" ]; then
  # The source archive has no Git metadata. Keep all release outputs outside
  # the development package and use the commit selected by the packer.
  source_root=${1:?missing source directory}
  pkg=${2:?missing package directory}
  commit=${3:?missing commit}
  out_name="kcl_wasm_lib_${commit:0:12}"
  cd "$source_root/rust"
  wasm-pack build kcl-wasm-lib --release --target=web --scope=kittycad \
    --out-dir="$pkg" --out-name="$out_name" -- --locked

  wasm_files=("$pkg"/*.wasm)
  if [[ ${#wasm_files[@]} -ne 1 || ! -f ${wasm_files[0]} ]]; then
    echo "Expected exactly one Wasm binary in $pkg" >&2
    exit 1
  fi
  printf '\nexport const wasmFilename = "%s";\n' "${wasm_files[0]##*/}" >> "$pkg/$out_name.js"
  printf '\nexport const wasmFilename: string;\n' >> "$pkg/$out_name.d.ts"
  exit 0
fi

if [ "${VERCEL_ENV:-}" = preview ]; then
  SKIP_WASM_OPT=1
fi

rm -rf rust/kcl-wasm-lib/pkg
mkdir -p rust/kcl-wasm-lib/pkg
rm -rf rust/kcl-lib/bindings

cd rust

wasm_pack_args=(build kcl-wasm-lib --release --target=web --out-dir=pkg --scope=kittycad)
if [ -n "${SKIP_WASM_OPT-}" ]; then
  wasm_pack_args+=(--no-opt)
fi
wasm-pack "${wasm_pack_args[@]}"

cp -R kcl-lib/expected-bindings/ts-rs kcl-lib/bindings
cp kcl-wasm-lib/pkg/kcl_wasm_lib_bg.wasm ../public
cp kcl-wasm-lib/README.md kcl-wasm-lib/pkg/README.md
