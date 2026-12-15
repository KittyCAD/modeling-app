# kcl-wasm-lib

WASM build of the `kcl-lib` crate.

## WARNING!

*WE OFFER THIS WITH NO BACKWARDS COMPATIBILITY GUARANTEES.*

*USE IT AT YOUR OWN RISK.*

## Loading Wasm

The package root exports the wasm-bindgen module. Its default initializer
loads the adjacent Wasm binary. Hosts that serve the asset separately should
copy the file named by `wasmFilename` without renaming it. A worker can then
load the asset from the host origin.

```ts
import init, { wasmFilename } from '@kittycad/kcl-wasm-lib'

const response = await fetch(new URL('/' + wasmFilename, location.origin))
if (!response.ok) throw new Error(`Wasm request failed (${response.status})`)
await init({ module_or_path: await response.arrayBuffer() })
```

## TypeScript bindings

The `ts-rs/` directory preserves the generated source tree.

- Use TypeScript bundler resolution for type imports.
- Import runtime values from the corresponding JavaScript subpath.
- Include `ESNext.Disposable` when checking the wasm-bindgen declarations
  with the ES2024 libraries. They use `Symbol.dispose`.

```ts
import type { ExecOutcome } from '@kittycad/kcl-wasm-lib/ts-rs/ExecOutcome'
import type { JsonValue } from '@kittycad/kcl-wasm-lib/ts-rs/serde_json/JsonValue'
import commands, { STD_LIB_ENUMS } from '@kittycad/kcl-wasm-lib/ts-rs/StdLibCommands.js'
```

The installed `package.json` records the full modeling-app source commit
in `gitHead`. Published packages also have npm provenance.

## Building a local release archive

Install the build tools from the repository root.

- Use the Node version in `.nvmrc`. Run `npm ci`.
- Install the Rust toolchain specified by `rust/rust-toolchain.toml`,
  including the `wasm32-unknown-unknown` target.
- Install wasm-pack 0.13.1.

Run `npm run pack:wasm`. The command builds KCL from the current commit in a
temporary directory. Uncommitted Rust edits are excluded. The packaging
scripts and this README come from the checkout.

- The build regenerates the bindings and checks the committed snapshot.
- A clean consumer installs the tarball offline. It type-checks the package
  and executes the parser.
- The command saves the verified archive under `rust/target/kcl-wasm-package/`.
  It prints the archive path and SHA-512 digest. It never publishes.

Before merging changes to the loader or asset lookup, run
`node scripts/verify-kcl-wasm-package.mjs --browser <tarball-path>` with
Google Chrome installed. This separate check exercises both worker loading
paths.
