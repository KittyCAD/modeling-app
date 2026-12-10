#!/bin/sh
set -eu

cd /work
cat > plugin.rs
cp /compiler/Cargo.toml .
cp /compiler/Cargo.lock .
export CARGO_HOME=/work/cargo
export CARGO_TARGET_DIR=/build
export CARGO_PROFILE_RELEASE_BUILD_OVERRIDE_DEBUG=false
export RUSTFLAGS="--remap-path-prefix=/work=. -C link-arg=--import-memory -C link-arg=--initial-memory=4194304 -C link-arg=--max-memory=8388608"
if ! cargo --config /compiler/config.toml build --release --locked --offline --jobs 1 \
    --target wasm32-unknown-unknown --color never > diagnostics 2>&1; then
    head -c 32768 diagnostics >&2
    exit 2
fi
head -c 1048577 /build/wasm32-unknown-unknown/release/zds_guest.wasm
