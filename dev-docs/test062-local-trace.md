# TEST062 local Electron trace

Quit the previous Zoo dev instance first (Electron takes a single-instance
lock). This worktree already has local dependencies and an optimized release
WASM build. To rebuild the chunked WASM and launch:

```sh
cd ~/zoo/worktrees/test062-local-diagnostics
CARGO_NET_OFFLINE=true npm run build:wasm
ZOO_TEST062_TRACE=1 npm run tron:start
```

Once the app opens, in another terminal:

```sh
tail -n 20 -f ~/.zoo-test062/trace.jsonl
```

Open TEST062 the same way and keep the window in the foreground. Note the
wall-clock time of the freeze, toast and first drag attempt. The file is
append-only across launches; `main.start` begins a new `session`. Quit the
app to stop sampling. Omit `ZOO_TEST062_TRACE` on subsequent normal runs.

- `time` is main's UTC receive/write time; `rendererMs` is the renderer's
  wall-clock time at emission (Unix milliseconds). `run` identifies a real
  execution, even on cache hits. `execute.queued` is a request, not a run.
  `connection.reconnect` records a reconnect request; `connection.created`
  with a different ID records an actual replacement connection object.
- `wasm.return` means the native Promise delivered the final JS result,
  before JS conversion and engine command draining. `tree.publishStart` and
  `tree.published` bracket the legacy editor's operations publication and
  editor dispatch. `rows` counts all modules; publication does not mean React
  finished layout/paint.
- Group `glb.*` by `load`. `generation` and `version` are captured at start;
  `currentGeneration` and `currentVersion` are read at settlement. A stale
  settle is a discarded load, not another execution. `reason` at start
  distinguishes renderer initialization from execution completion. A cached
  scene can finish an execution without a new GLB load. Failure records give
  the stage and a fixed error category instead of raw text or a stack.
- `process.sample` runs in main every five seconds. Match the milestone `pid`
  to the sample for that renderer. `workingSetKiB` is per-process resident
  memory, not JS heap; processes can share pages. `wasmCapacityBytes`, where
  present, is allocated linear-memory capacity, not live WASM allocations.
  Gaps in `renderer.tick` while main keeps sampling suggest the renderer did
  not service its timer; background throttling can also cause gaps. Short
  peaks between samples can be missed.
- A renderer killed during a synchronous handoff may leave only a start
  record. `renderer.gone` can give the process exit reason. Main writes stay
  on disk if the renderer exits; IPC not yet delivered can be lost. The trace
  measures milestones, not frame rate or drag latency.

## Post-WASM renderer CPU capture (editor path)

Quit the previous dev instance and leave DevTools closed. The profiling
worktree has its own copy of the diagnostics dependencies, bindings and
chunked release WASM. From this machine:

```sh
cd ~/zoo/worktrees/test062-post-wasm
export PATH="$HOME/.nvm/versions/node/v24.22.1/bin:$PATH"
env -u ZOO_TEST062_TRACE ZOO_TEST062_POST_WASM=1 npm run tron:start
```

Open TEST062 as usual, keep the window foregrounded, and wait for the
tree. Main writes `~/.zoo-test062/profiles/<run>.json` (renderer phase
timestamps, counts, PID, main UTC start) and `<run>.cpuprofile` (V8 CPU
stacks). The UUID is shared with milestone tracing if separately enabled;
the command above leaves the existing `trace.jsonl` alone. To inspect:

```sh
node scripts/read-test062-profile.mjs ~/.zoo-test062/profiles/*.json
```

Only successful native returns in the editor with at least 100,000 operation
rows qualify. Four attempts per app launch, one at a time, 4 ms sampling
interval, 90 s main-side stop timer, 8 MB maximum saved CPU profile per run.
No timer, debugger attachment or profiling IPC bridge on normal launches.
No per-row instrumentation. The CPU file keeps function names, script IDs,
locations, samples and timing, discarding script URLs and source. The sidecar
never includes KCL, findings text, graph contents, arguments or variable values.
`count`, when present, is rows at return, converted artifacts, lint findings,
or index entries respectively. Main can save received points if the renderer
dies, but cannot recover V8 samples after renderer loss.

### Reading the interval

- `wasm.return` is the renderer continuation after `Context.execute()` resolves.
  Rust already ran `execute_typed` and `history::serialize_delta`: envelope
  serialization, JS arrays, JSON parsing and filling all rows are **before**
  this point. `sampling.ready` measures the row-count check and debugger
  handshake; conversion does not begin until V8 sampling is active.
- `state.converted`: `execStateFromRust` builds a Map and translates artifact
  node paths, filters refactor metadata, and passes operations by reference.
  Then default planes can notify listeners. `drain.start -> drain.done` awaits
  `Promise.all` of the pending non-scene modeling commands captured on entry.
- Next come filename watchers, the WASM-instance await, AST stringify and
  `kcl_lint` (deserialize AST, fill paths, lint, return findings). After
  `lint.nativeDone`, `lintAst` derives diagnostics and awaits refactor actions.
  Depending on the findings those can rewrite/recast an AST or scan a graph;
  offset conversion also encodes source text. An `async` label alone does not
  tell you whether the renderer was idle.
- `lint.done -> selection.done` includes diagnostics dispatch and selection
  filter reset (the scene command itself is not awaited). Next come settings
  lookup, logs/errors, code comparisons, compilation diagnostics, exec-state
  and variable signal updates. These can trigger synchronous consumers.
- `signals.done -> ast.done` includes AST cloning (also the previous AST when
  populated) and CodeMirror dispatch. `ast.done -> index.done` constructs
  and sorts the artifact index. `index.done -> graph.done` includes editor
  dispatch. The two 200 ms graph callbacks are scheduled, not awaited.
- Remaining work includes generation signals, modeling/log events, possible
  thumbnail setup and optional awaited scene-preference replay. Sampling
  stops before final ownership checks and `tree.publishStart`, then those
  checks run after the stop reply. The sidecar ends before stop/persistence
  overhead; the regular trace, if enabled, includes it. `publication.check`
  does not guarantee publication. `aborted` and `timeout` are partial runs.
- Compare elapsed spans with sampled stacks. `(idle)` is evidence of available
  renderer time; `(garbage collector)` is sampled GC; `(program)` or missing
  samples are not proof of either. Renderer main-thread samples do not measure
  engine, worker or GPU activity. Sampling is statistical, and native/WASM
  frames can be unnamed. A single hot leaf can have multiple callers.

### Evidence before a real CPU capture

The original trace has ten editor runs at 2,005,403 rows: nine gaps of
27.698-33.718 s, one of 56.618 s. There were no renderer ticks inside any of
those gaps; main continued recording process samples. This motivates looking
for renderer work but does not identify a function or rule out async waits.
The 16,554-row run took 107 ms.

Offline Electron smoke measurement (one synthetic run): 2,005,403 shared
placeholder rows, 100,000 synthetic artifacts with short node paths, 5,000
generated KCL assignments, zero findings. Production conversion and indexing
function bodies and release WASM lint were exercised in isolation. Sampler
setup took 40.5 ms, conversion 51.4 ms, an injected 150 ms timer took
150.7 ms, stringify/native lint 55.7 ms, and indexing 46.9 ms. The CPU file
contained 68 samples including `artifactGraphFromRust`, `buildArtifactIndex`,
WASM frames, 29 idle and one GC sample. This validates the recorder and
distinguishes the injected wait from CPU work. The synthetic run omits real
model contents, diagnostics actions, editor subscribers and memory pressure;
it does not establish which phase takes 30 seconds on TEST062.
