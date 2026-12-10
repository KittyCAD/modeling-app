# Plugin compatibility fixtures

`count-lines-original.wasm` is the first compiled Rust line-count example.
It was built with the original typed SDK using Rust 1.100.0 for
`wasm32-unknown-unknown`. It predates explicit API versions in the Wasm
metadata. ZDS reads that metadata as v1.

Its SHA-256 is
`0d0ce3accffbd56ffee9a0ce3f3e1b9756c534aaf1d78e19e8d82803610238c4`.
Keep these bytes unchanged. Add a new fixture when a later release introduces
a new format or contract that needs coverage.
