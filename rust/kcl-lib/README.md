# KCL

This contains the KCL standard library, executor and test suite.

For using it, see [the API docs](https://docs.rs/kcl-lib).

For developing it, see [CONTRIBUTING.md](contributing.md)

## Debugging the KCL execution cache

- [`get_changed_program`](src/execution/cache.rs) requests a full rerun on file, project directory or KCL version changes. Other settings can be reapplied.
- Matching main ASTs or digests allow reuse unless [`CheckImportsOnly`](src/execution/mod.rs) detects changes in imported files.
- A shorter body, a different statement digest or a changed significant inner annotation forces a full rerun.
- For a pure append, `generate_changed_program` keeps the scene and returns only the new statements.
- If a new `Program` field affects execution, include it in [`Node<Program>::compute_digest`](src/parsing/ast/digest.rs) to avoid stale results.
  Vary just that field between parses (see `test_annotations_digest`). Check that the digest changes and the program reruns.

## Parse-only CLI

`kcl-parse` is for internal use only for now.

Build `kcl-parse` from the `rust/` directory:

```sh
cargo build --locked -p kcl-lib --bin kcl-parse > /tmp/kcl-parse-build.log 2>&1
```

Parse one file:

```sh
./target/debug/kcl-parse program.kcl > verdict.txt 2> diagnostics.txt
```

Read source from standard input:

```sh
./target/debug/kcl-parse - < program.kcl > verdict.txt 2> diagnostics.txt
```

Omitting `FILE` also reads from standard input. Input must be UTF-8.

- Accepted source prints `accept` on stdout and exits with status `0`.
- Rejected source prints `reject` on stdout and exits with status `0`. The first
  parser error is reported on stderr with source context.
- Invocation failures exit with status `2`.
- Input/output failures exit with status `2`.
- Internal parser errors exit with status `2`.

Tool failures report a diagnostic on stderr. They do not produce a source
acceptance verdict. A failed write to stdout can leave a partial verdict.

The CLI calls `Program::parse_no_errs` using the original source.

- Warnings do not cause rejection.
- Parser version handling is unchanged.
- Imported files are not loaded.
- Programs are not executed.

- `--help` prints usage and exits with status `0`.
- `--version` prints the binary version and exits with status `0`.
