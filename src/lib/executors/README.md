# Requested editor computations

An executor owns independently requested computations for one editor. Creating or
acquiring it does no computation. Contributions to `executorCapabilityFacet`
describe eligibility, additional dependency revisions, and an `execute` function.

```ts
const input = executor.input(capability)
const result = executor.result(capability)
await executor.run(capability)
```

`input` observes the current eligible source, contents, and dependency revision.
`result` observes the last completed attempt's input, data or error, completion
identity, progress, and freshness. Its `requested` field identifies the active
request's input, falling back to the completed input when idle. Each request gets
a distinct input object, including requests with unchanged values, so consumers
can capture additional inputs once per request. Before any request,
there is no completed input and the result is stale.

An edit, rename, language change, or dependency revision can mark a result stale
without executing, clearing its data, or interrupting requested work. A run may
finish successfully against older input and publish a stale result. Returning to
the same source, contents, and revision restores freshness. Revisions compare with
`Object.is`; producers must publish new values when their dependencies change.

`run(capability)` captures the entrypoint and invokes the capability synchronously,
so adapters can capture additional inputs before their first asynchronous wait.
It returns when that request finishes or is cancelled. Execution errors are
collected in the result rather than rejected. A newer request interrupts only the
same capability's preceding request. Late replies cannot publish. Other capabilities
keep their results and active work. The last completed attempt remains visible
while a replacement runs; a completed failure replaces that attempt with an error.

Changing applicability retains a stale result; a run request for an ineligible
capability does nothing. Withdrawing a contribution cancels its work and removes its
results. Closing the editor, project, or executor cancels all its work and closes
its Effect scope. Requests after shutdown do nothing. Creating or acquiring an
executor for an already closed editor returns an Error.

`output` provides collected data/error summaries and typed `get(capability)` access.
Since capabilities run independently, they may describe different inputs. Its
source/contents identify the most recent request; use `result(capability)` for the
input and freshness of an individual result. Duplicate capability IDs can collide
in summaries; typed access and execution ownership use capability object identity.

Unnamed buffers can make a registered capability eligible through a mode's
executor lease, regardless of its filename matcher. `executionContext` acquires
this eligibility without starting work; consumers call `run` or install an
automatic policy. Releasing the last unnamed-mode lease cancels pending work
that no longer matches normally. Completed results remain available as stale
results. Named buffers use normal capability matching.

## Automatic execution policy

`acquireAutomaticExecution(executor, capability, enabled?)` leases a policy that
requests input initially and when it changes. Multiple mode contexts share one
policy for the same executor and capability. Any enabled lease permits automatic
requests. Releasing the last lease stops scheduling without cancelling requested
work. Executor shutdown also stops the policy.

The policy coalesces synchronous edits and waits for active work to finish before
requesting the newest input, skipping intermediate edits. Disabling it cancels
queued requests. Re-enabling it catches up if the result is stale; it does not
rerun a fresh result or repeatedly retry a failed unchanged input.

`executionContext(capability, getExecutors)` acquires a shared executor and typed
result observation without installing a policy. Its optional third argument is an
enabled reader that explicitly acquires the automatic policy. Markdown uses
`() => true`; other consumers can supply a setting or call `run` from a command.

## Assembly and lifetime

The Plankton factory publishes `executorsService` and owns executor cleanup.
Contributions and project sessions are observed composition inputs. Replacing
capabilities preserves the service and editor resources.

Executors are independent of focus and React mounts. Mode contexts lease a shared
executor for their editor; explicitly created executors remain independent even
for the same editor. Switching modes and remounting components retain acquired
contexts. Closing the final leased mode closes its executor. Separate editor
instances retain independent executions even when they refer to the same source.

### Reading another capability

Inside `execute`, use `await context.requireResult(source)` to read a
contributed capability on the same executor. The result is typed from
`source`. A fresh success is reused. Readers share a matching request
and receive the same success or error. A later request retries a failed
dependency once. An explicit `run` can supersede an in-flight request.
Withdrawing the last reader cancels only work started for readers.

Await one dependency at a time. Cycles, superseded requests and unavailable
inputs return errors. Reading a result does not subscribe to future changes.
Include the source's revision in the dependent's `revision` when its result
depends on more than editor contents and path.

### Live capability resources

A capability can define synchronous `acquire(executor, onDispose)`. Register
each cleanup immediately and capture what it needs while the provider exists.
A throw or returned error unwinds partial setup in reverse order. Put async
work in the operation, where the attempt's abort signal is available.

- An Area calls `executor.retain(capability)` and registers the successful
  lease's `release` with its own disposal callbacks.
- During execution, `context.borrow(capability)` holds the resource until
  that attempt finishes or is cancelled. This includes borrowing an existing
  Area's resource. The Area can close first. A dependent that needs a live
  resource after reading a result must borrow it for its own operation.
- `context.requireResult(capability)` reads data. Cached data and
  `executor.currentResource(capability)` observations hold no lease.

Each executor shares one child Effect scope per acquired contribution object.
The final release closes it even if the editor stays open. Withdrawal cancels
borrowers and closes the resource, as does executor shutdown. A release from
an older lifetime cannot close a replacement.

### Worked example — Model Tree

[Model Tree](../modelTree/executor.tsx) derives the hierarchy from evaluated
variables. Its Plankton factory observes the KCL service so a replacement
provider installs a new dependency object. The computation shares the
evaluation's revision and has no download side effects.

```ts
const tree = defineExecutorCapability({
  id: 'kcl.model-tree',
  matches: geometry.evaluation.matches,
  revision: geometry.evaluation.revision,
  async execute(_contents, { requireResult }) {
    const result = await requireResult(geometry.evaluation)
    if (result instanceof Error) return result
    return { ...result, items: readKclModel(result.model.variables) }
  },
})
```

An explicit request can run without a pane. [KCL](../kcl/README.md#reading-evaluations-and-using-live-geometry)
can reuse captured data or borrow a temporary connection. A mounted Area
retains live evaluation access and schedules the tree only when KCL reports
a current model. Two Areas share that evaluation and the tree computation.
Each owns its selection, drafts and download cancellation.

Apply checks the draft's source files and writes through the originating
Editor so undo belongs to that document. Write IFC checks the displayed
result and its live model before exporting and again before download.

### Worked example — cached drawing sheets

[Drawings](../kcl/drawings/registry.ts) uses the same evaluation as Model
Tree. It needs only sheet names, sizes and units. Its capability follows
`geometry.dataRevision` so closing a scene leaves the sheet data current.

```ts
async function readSheets(context: ExecutorRunContext) {
  const result = await geometry.requireData(context)
  if (result instanceof Error) return result
  return { sheets: getDrawingSheets(result.model.variables) }
}
```

KCL resolves the typed evaluation dependency after any matching live refresh.
With no live reader it can use a detached snapshot of the same entrypoint and
working files without connecting or executing native code. A cache miss may
borrow geometry for the duration of the request. The completed sheet list
owns no connection. Changes to files or the execution environment invalidate
the data. The cache does not persist across app restarts.

### Variables and source capture

[Variables](../kcl/registry/variables.ts) requests `kcl.execution` with
`requireResult`. It joins a matching capture and runs the mock interpreter
with the settings captured before awaiting imports. It never requests a
scene. Reserve `executor.run(source)` for explicit Render code requests
that should supersede earlier work. [Data Areas](../kcl/execution/reader.ts)
share automatic demand and follow those explicit captures. With automatic
rendering disabled, edits only invalidate existing data.
