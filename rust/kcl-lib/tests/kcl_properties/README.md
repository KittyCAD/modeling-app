## Geometry property tests

Run the offline checks from `rust/` with `cargo test -p kcl-lib --test kcl_properties`.
The live test is ignored by default. With `ZOO_API_TOKEN` set, run it manually from the same directory.

```sh
PROPTEST_RNG_SEED=42 PROPTEST_CASES=10 KCL_PROP_TIMEOUT_SECS=10 \
  cargo test -p kcl-lib --test kcl_properties -- --ignored --nocapture
```

Omit the seed for a random run. The test prints the replay command. The defaults are
10 cases and 10 seconds per execution, including parsing, solving and modeling.
Each distinct source gets a fresh geometry-only session. Measurement has a separate
15-second limit. Three consecutive setup failures stop the run. Three execution
hangups on the same source flag a suspected engine crash.

On failure the test shrinks the case while preserving the failing stage and property.
Look in the printed directory under `target/kcl-property-failures/` for `report.json`,
`main.kcl` and, for comparisons, `baseline.kcl`. From that directory run
`zoo kcl snapshot main.kcl preview.png`. The report includes the seed, measurements,
timings and available API call IDs. Copy any examples you want to keep before
cleaning the Cargo target directory.

