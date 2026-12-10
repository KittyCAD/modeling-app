#!/usr/bin/env bash
set -euo pipefail

if [ "${VERCEL_ENV:-}" = preview ]; then
  SKIP_WASM_OPT=1
fi

rm -rf rust/kcl-wasm-lib/pkg
mkdir -p rust/kcl-wasm-lib/pkg
rm -rf rust/kcl-lib/bindings

cd rust

wasm_pack_args=(build kcl-wasm-lib --release --target=web --out-dir=pkg --scope=kittycad)
if [ "${KCL_WASM_PUBLISH:-}" = "1" ]; then
  out_name="kcl_wasm_lib_$(git rev-parse --short HEAD)"
  wasm_pack_args+=(--out-name="$out_name")
fi
if [ -n "${SKIP_WASM_OPT-}" ]; then
  wasm_pack_args+=(--no-opt)
fi
wasm-pack "${wasm_pack_args[@]}"

cp -R kcl-lib/expected-bindings/ts-rs kcl-lib/bindings

if [ "${KCL_WASM_PUBLISH:-}" = "1" ]; then
  pkg=kcl-wasm-lib/pkg
  wasm_files=("$pkg"/*.wasm)
  if [[ ${#wasm_files[@]} -ne 1 || ! -f ${wasm_files[0]} ]]; then
    echo "Expected exactly one Wasm binary in $pkg" >&2
    exit 1
  fi
  printf '\nexport const wasmFilename = "%s";\n' "${wasm_files[0]##*/}" >> "$pkg/$out_name.js"
  printf '\nexport const wasmFilename: string;\n' >> "$pkg/$out_name.d.ts"
else
  cp kcl-wasm-lib/pkg/kcl_wasm_lib_bg.wasm ../public
fi
cp kcl-wasm-lib/README.md kcl-wasm-lib/pkg/README.md
