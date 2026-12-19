# KCL property testing implementation brief

Build a manually run Rust integration test in `kcl-lib` that generates valid KCL programs, executes them against the real engine, and checks their geometry. A developer should be able to reproduce a failure from a seed or open the minimized KCL directly in the Zoo CLI.

Keep this out of CI. Leave new engine or interpreter bugs for separate branches with focused regression tests. Preserve the failing programs and report what went wrong.

## 1. Set up the test and its boundaries

Work from `rust/`. Follow the [workspace instructions](../AGENTS.md) and [verification guide](../../CONTRIBUTING.md#verifying-without-updating-results). Use the existing `proptest` dev dependency. Suggested location is `kcl-lib/tests/kcl_properties/main.rs` with sibling modules. Gate engine code on the `engine` feature and mark the live test `#[ignore]`. Leave CI configuration unchanged.

Keep three independent responsibilities. The test entry point coordinates them.

| Component                  | Input                                              | Output                                                                       |
| -------------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------- |
| Generator and KCL renderer | Seeded proptest runner                             | Structured `TestCase` and standalone KCL sources with expected binding names |
| Geometry calculator        | Structured model                                   | Expected measurements in common units                                        |
| Property tester            | Sources, expected properties and run configuration | Observations or a structured failure identifying the program and property    |

Use a `Strategy<Value = TestCase>` so proptest can shrink dimensions, holes, mutations and variations individually. Seeding a second random generator inside the strategy would lose that ability. Keep the calculator independent of KCL, the engine, and the renderer's geometric calculations. The runner should know how to compare measurements without knowing how to construct a slot or calculate its area.

**Done when** a fixed seed reproduces the same cases and the generator and calculator can run offline.

## 2. Generate valid programs

Suggested model structure, with all physical lengths stored in millimetres.

- `TestCase` contains a `Model` and an ordered `Vec<Variation>` of length 0 to 3.
- `Model` contains default units, an outer profile, zero to two holes, positive extrusion height and an optional solid mutation.
- Profiles include a rectangle, triangle, circular sector and slot. A slot is a rectangle of length L and width 2r capped at opposite ends by semicircles of radius r. Use real arcs for slots and sectors.
- Holes are circles or axis-aligned squares with explicit centers and sizes. Cut through the full extrusion.
- Mutations include a fillet, chamfer or cube subtraction. Select only compatible combinations. Start with straight exterior edges on rectangular prisms for edge cuts. Choose a cube with known positive overlap that leaves one connected solid.
- Variations are `Appearance { color, opacity }` and `ChangeUnits { units }` only. Both must preserve volume, surface area and all bounding box coordinates. Exclude translation and rotation.

Use bounded dimensions with clearance from degeneracies. Derive hole positions, radii and cuts from the available space so they stay strictly inside their allowed regions, separated from each other and clear of unrelated cuts, including during shrinking. Keep the result a single solid. Treat unexpected execution errors as failures. Never discard cases based on engine responses.

Render KCL 3.0 with `@settings`, explicit sketch blocks on XY, a region and a positive normal extrusion. Use simple, explicitly positioned geometry. Defer randomized constraints, sweeps and revolves. Exercise `defaultLengthUnit` with `mm`, `cm` and `in`. Convert every dimensional input, including coordinates, holes, tools and cut sizes, when changing units. Use unsuffixed lengths where appropriate so default units actually affect evaluation. Preserve enough numeric precision for closure and tangency.

Render separately executable sources for the plain extrusion, the mutated solid when present, and the final solid with the ordered variations applied when present. Compare the varied result to its unvaried counterpart. Avoid redundant executions for identical sources. Ensure unit changes exercise genuinely different units. Give each source an explicit final solid binding, handling collection-valued operations such as [subtract](../kcl-lib/std/solid.kcl) deliberately.

**Done when** deterministic offline cases cover every profile, unit, hole type and count, mutation and variation, and the generated sources parse. Include a combined appearance and unit change.

## 3. Calculate expected geometry

Calculate profile area and perimeter independently in Rust. Use radians for the sector angle. For a through-hole, subtract its area and add its perimeter to the exposed boundary length.

| Profile                     | Area                | Perimeter           |
| --------------------------- | ------------------- | ------------------- |
| Rectangle                   | w × h               | 2(w + h)            |
| Triangle                    | base × altitude / 2 | Sum of side lengths |
| Circular sector, 0 < θ < 2π | r²θ / 2             | 2r + rθ             |
| Slot                        | 2rL + πr²           | 2L + 2πr            |

For net area A, total boundary length P and extrusion height H, expect volume AH and surface area 2A + PH. Derive bounds from the actual placement, including any axis extrema along arcs. Interior holes preserve outer bounds.

For each mutation, assert a strict volume decrease and calculate the removed volume for the supported geometry. A cube removes its intersection volume. On an isolated right-angle exterior edge of length E, a full-length equal-leg chamfer removes E d² / 2 and a full-length fillet removes E r²(1 − π/4). Restrict these formulas to cuts with that constant cross section. Compare varied and unvaried measurements even when a mutated surface area or bound has no analytic prediction.

**Done when** hand-calculated fixtures verify the calculator, including a holed profile, both curved profiles and each supported cut. For example, a 20 × 10 mm rectangle with a 2 × 2 mm through-hole extruded 5 mm has volume 980 mm³ and surface area 732 mm².

## 4. Run and check each program

Use an isolated real geometry-only scene for each execution. Keep the connection open through measurement and close it on success, failure and timeout. Useful local examples follow.

- [Executor contracts](../kcl-lib/e2e/executor/cache_contract.rs) show context setup, execution, cleanup, volume and scene solid IDs. [The test server](../kcl-lib/src/test_server.rs) offers `new_context`. Its `execute_with_exec_outcome` closes the session before measurements can be made.
- [Rendering contracts](../kcl-lib/e2e/executor/render_settings_contract.rs) show how to read a `KclValueView::Solid` from `ExecOutcome.variables`.
- [Simulation tests](../kcl-lib/src/simulation_tests.rs) show the combined `PhysicalProperties` command and numeric comparisons. Missing measurements are failures for these solids.

Check every execution for success, no error diagnostics, and elapsed time strictly below a configurable limit (default 10 seconds per attempt). Include parsing, solving and modeling. Exclude connection setup, backoff, subsequent measurement queries and teardown. Enforce a timeout as well as checking elapsed time. Bound measurement calls separately so a stalled query cannot hang the run.

Check that the expected binding contains a solid and that its ID matches the sole solid in the engine scene. Require finite positive volume and surface area, finite bounds and positive extent on every axis. Compare analytic predictions and variation invariants in mm, mm² and mm³. Compare both center and dimensions, or both min and max, for bounds. Use documented absolute and relative tolerances per quantity. Reject non-finite values before comparing.

### Retry policy

- Retry initial connection failures separately. They consume neither execution time nor hangup retries and must never become failing KCL examples. Allow interruption and report persistent setup problems distinctly from property failures.
- For an unexpected disconnect during execution, use the existing [WebSocket classification](../kcl-lib/src/engine/engine_manager/ws_transport.rs) and match `KclError::EngineHangup`. The [general retry helper](../kcl-lib/src/util.rs) also retries `EngineInternal` and lacks the required backoff.
- Retry the identical source twice in fresh sessions with exponential backoff plus jitter. Fail on the third hangup and label it a suspected engine crash. Record available API call IDs. Ordinary KCL errors, failed assertions and execution timeouts fail immediately.

**Done when** offline tests with simulated outcomes verify setup retries, recovery after a hangup, three hangups, a non-retryable error and timeout handling without waiting on real network failures.

## 5. Save and verify failures

Shrink failures while preserving the failing property. Avoid replacing a geometry mismatch with an unrelated timeout or connection problem. Write the minimized case once to a unique local directory outside tracked fixtures, for example `rust/target/kcl-property-failures/<run-id>/`. Print the path and replay command.

- `main.kcl` is the standalone failing program. Include `baseline.kcl` when comparison requires a second program.
- Record the minimized structured case, seed, run configuration, failed property, expected and available actual measurements, timing and diagnostics. Keep credentials out of artifacts.

Document the manual command from `rust/`. The following is the proposed interface for the implementation. Use an existing `ZOO_API_TOKEN` for the live run.

```sh
cargo test -p kcl-lib --test kcl_properties
PROPTEST_RNG_SEED=42 PROPTEST_CASES=10 KCL_PROP_TIMEOUT_SECS=10 \
  cargo test -p kcl-lib --test kcl_properties -- --ignored --nocapture
```

**Done when** the ordinary command skips live execution, a seeded live run exercises real geometry, and an intentionally induced mismatch in a harness test produces a replayable minimized file. Verify equivalent models in all three units. Run `cargo +nightly fmt --check` and `just lint`. Report any missing credentials, unverified checks or discovered KCL failures in the handoff.
