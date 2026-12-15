#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { copyFileSync } from 'node:fs'

// Developers run this during Rust edits, when local TypeScript bindings and
// source formatting may contain work in progress. Keep those tasks separate.
const rust = new URL('../rust/', import.meta.url)
execFileSync(
  'wasm-pack',
  [
    'build',
    'kcl-wasm-lib',
    '--dev',
    '--target',
    'web',
    '--out-dir',
    'pkg',
    '--scope',
    'kittycad',
  ],
  { cwd: rust, stdio: 'inherit' }
)

// The browser loads its Wasm binary from public/. Copy it after a successful
// build so a compilation error leaves the previous binary available.
copyFileSync(
  new URL('kcl-wasm-lib/pkg/kcl_wasm_lib_bg.wasm', rust),
  new URL('../public/kcl_wasm_lib_bg.wasm', rust)
)
