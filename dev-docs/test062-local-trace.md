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
