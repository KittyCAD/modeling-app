# Final history handoff probe

From `rust/`, using the pinned Rust toolchain, matching `wasm-bindgen` CLI
(0.2.130), and Node 26:

```sh
CARGO_PROFILE_RELEASE_DEBUG=0 cargo build --offline --locked --release \
  --target wasm32-unknown-unknown -p kcl-wasm-lib --example history_probe
wasm-bindgen --target web --out-dir target/history-js \
  target/wasm32-unknown-unknown/release/examples/history_probe.wasm
node kcl-wasm-lib/examples/history_probe.mjs verify
node --expose-gc kcl-wasm-lib/examples/history_probe.mjs baseline 100000
node --expose-gc kcl-wasm-lib/examples/history_probe.mjs chunks 100000
```

Both arms run in the same release binary so the compiler, allocator, generated
glue, and input generator match. `baseline` calls the exact `from_serde(&delta)`
used by commit `7b247aa64d`; `chunks` calls the candidate production function.
Each invocation gets a new Node process and WASM instance. The fixture uses a
small successful KCL result from a live-mode executor with an in-process mock
transport. For scaling, replace its operations with independently generated
stdlib calls (7/8 root, 1/8 imported, one empty module). Retain one additional
Rust delta clone in both arms to simulate live state. This is not a replay of
the app's heap layout, engine, or Wall model.

Timing covers only the synchronous handoff, including dropping the consumed
Rust delta. Capacity is WASM linear memory size, including unused allocator
space; it cannot shrink, so the post-handoff reading captures the high-water
mark. Neither metric measures total browser memory, frame responsiveness, or
Feature Tree rendering. Small correctness cases compare complete JS objects.
Scaling runs validate all module lengths and every operation name in order,
outside the timed interval.

## Local results

On a 16 GiB Apple M1 Pro, Rust 1.100 and Node 26.12.1, both paths
completed at 2 million operations. Before the handoff both had 659.19 MiB
of WASM capacity. The baseline grew to 1683.81 MiB; the chunked handoff
grew to 660.06 MiB. All rows were present and in order.

Three fresh processes per arm and size, alternating pair order. Peak capacities
were repeatable. Handoff times below are medians; at 2M the baseline range was
3.715-4.288 s and the chunked range was 2.619-2.773 s. The 100k and 500k timings
use a repeat after the app release build finished.

| Rows | Baseline peak MiB | Chunked peak MiB | Baseline ms | Chunked ms |
| ---: | ---: | ---: | ---: | ---: |
| 100,000 | 114.75 | 51.19 | 136 | 129 |
| 500,000 | 435.13 | 179.38 | 731 | 639 |
| 1,000,000 | 851.31 | 339.63 | 1589 | 1277 |
| 2,000,000 | 1683.81 | 660.06 | 3866 | 2681 |

The JS equality checks covered a first execution, a cache hit (the same
nonzero scene generation), empty module arrays, multiple chunks in different
modules and oversized escaped UTF-8 rows at the start, middle and end.
They also checked the byte size of actual `JSON.parse` inputs: history arrays
were at most 256 KiB and oversized rows were parsed individually.

The complete JS history still has to fit, the non-history envelope is still
parsed in one call, and the handoff is synchronous. An authorized,
engine-backed Wall A/B in the app is the next test: record whether the
final result arrives, the longest UI stall, and whether the complete tree
and viewport are usable.
