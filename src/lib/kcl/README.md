# KCL editors

This package adds KCL syntax to Code views and Modeling and Variables modes to project-owned
editors. A Code view edits the live document; a Modeling view executes its current
requested contents and presents the resulting model without waiting for a save.
Automatically Render controls requests after edits; Off retains the displayed
model and marks it out of date until Render is requested. Opening a Modeling
context requests its initial model with either setting value. These
contributions require `zds_project_shell_refactor`.

Modeling views of one editor lease a shared executor. Its KCL output is a captured
source snapshot, including working imports; it contains no connection-specific
geometry or entity IDs. Each view separately owns an engine connection, native
context, camera, and the native execution result for that scene. Thus source
capture is shared, while native KCL execution still runs for each connection.
Consumers can explicitly create independent executors when they need that policy.

Variables is available from the KCL tab's view picker. It leases the same
executor and evaluates the captured sources, including unsaved imports, using
KCL's mock runtime without opening an engine connection. This is a separate
evaluation, not a read of a Modeling scene's memory. The legacy Variables pane
shares the tree and clipboard UI but still gets values from its KCL manager.

## From a document to a model

The registry contribution connects these parts:

1. **Capture sources.** The project source service captures the entrypoint and
   open imported buffers, including unsaved edits. Project sessions supply byte
   reads for other files. KCL declares its supported import types.
2. **Publish shared input.** The shared executor publishes the source snapshot.
   Buffer, imported-buffer, and project changes mark its result stale.
   A separate shared policy requests current sources while automatic rendering is on;
   explicit Render requests use the same capability. Open buffers are copied before
   asynchronous file-type discovery or storage reads.
   External storage updates enter through project/editor services first.
3. **Execute per scene.** `acquireKclExecutionPolicy` explicitly requests that snapshot in each
   view's `createKclViewExecution` owner and native runtime. Execution settings can
   request a scene while automatic rendering is on without
   recapturing sources. Native results and failures remain local to that view;
   source-capture failures are shared.
4. **Present.** `KclScene` attaches the scene and displays its streamed or local
   rendering. Switching tabs or remounting React attaches the existing session. The local
   renderer asks that retained scene whether initial camera framing is still
   needed, so a presentation remount preserves the camera.

The [executor guide](../executors/README.md) describes scheduling and output.
[Scene settings](scene/README.md#kcl-refresh-policy) explains how a
setting opts into execution refresh.

## Registry discovery

Importing the KCL contribution does not start the legacy app or initialize WASM.
The shared local-renderer view lives in
[`LocalWebGPUSceneView`](../../clientSideScene/localRenderer/LocalWebGPUSceneView.tsx);
the legacy `LocalWebGPUScene` wrapper supplies its app and modeling dependencies.
Native file-extension queries use the supplied module through
[`wasmFileExtensions`](../../lang/wasmFileExtensions.ts), independently of the
WASM startup helpers. Unit tests can discover the Code and Modeling contributions
without generated Rust bindings or a built WASM bundle.

## Ownership and lifetime

| Owner | Responsibility |
| --- | --- |
| Editor | Working text and undo history shared by its presentations |
| Project source service | Working-document precedence, project membership, captured bytes, and source revisions |
| Shared executor | Source-capture cancellation and connection-independent output |
| Modeling view context | Executor lease, scene session, preferences, and native-result observer |
| Variables view context | Executor lease, mock evaluation, and cancellation on source change or close |
| `createKclSession` | Connection startup, presentation attachment, resizing, and recovery |
| `createKclRuntime` | Native model memory and serialized execution, export, and disposal |

The session opens a connection once its mounted viewport has a usable size.
Closing one view releases its scene and executor lease; sibling views retain
their scenes and the shared executor. Closing the final lease releases that
executor. Explicit executor shutdown also closes its views' scene sessions.
Startup and execution have deadlines; cancellation also releases resources that
finish opening after their owner has closed.

Connection progress uses the shared `Loading` view. A connection failure displays
`ConnectionRecovery` with a Reconnect action. Manual retry and returning focus to
a failed or stale mounted scene use the same recovery path: start opening a fresh
connection and replay that scene's retained requested snapshot. With automatic
rendering off, recovery retains its captured native configuration as well; newer
edits remain unrendered. With automatic rendering on, recovery uses current native
settings, and the source policy independently catches up to current document input. A healthy sibling
does not rerun, and recovery does not refresh the shared executor. Source capture
can run while connections open; each native execution waits for its own scene.
Edits never cancel requested source capture or native work; automatic policies wait
for active work to finish and then request the newest input. Retained results carry
freshness separately from progress. Each attempt owns its callbacks, so late failures cannot replace a newer
connection. KCL execution errors are reported separately from connection failures.

Unexpected transport closes request automatic recovery, with a bounded retry
budget shared with the legacy WebSocket hook. Terminal failures wait for manual
retry. Browser connectivity and focus events recover only the affected session;
they do not reopen healthy sibling views. Disconnect reports include a view ID,
file, renderer, and the captured connection's diagnostic state.

Streamed sessions honor the stream idle timeout. Input and execution postpone
idling; activity resumes a paused scene. The session retains its last synchronized
camera pose across idle and transient reconnects, restoring it after the next
execution instead of framing the model again. Closing the view discards that pose.
Local rendering is exempt from idle teardown.

## Modeling interactions

`modelingBehaviorService` selects the behavior implementation for each Modeling
view. The default bundle installs
[`machineBehaviorExtension`](registry/machineBehavior.ts), which acquires the
legacy implementation after registry setup. The KCL view consumes its selection,
controls, input policy, and command-focus capabilities without receiving a manager
or actor. With no provider installed, the view still presents its executed scene.

A completed native execution can lend its model to the selected implementation.
The machine implementation constructs its `KclManager` and actor inside
[`machine/host.ts`](machine/host.ts), borrowing the view's scene, connection,
native context, and operation queue. It reuses the sketch tools, toolbar, and form
dialogs without allocating another renderer or native model. The manager does
not install another save listener, filesystem watcher, or scene-settings observer.

The machine's project-metadata adapter captures the view's project opening and
follows its title and entrypoint metadata. It supplies the manager and machine
with project identity without constructing a legacy project controller. Export
naming uses the same rules as the file route: root `main.kcl` uses the project
title or directory name, nested `main.kcl` uses its parent directory, and other
files use their own names. Selecting another project cannot retarget an existing
view's metadata.

The modeling mode view supplies commands to the application command service when the view has focus, then removes then when it is blurred. This prevents multiple modeling views from registering duplicate modeling commands to the command palette. The
application owns one command-bar actor; opening a dialog captures its target
view, so changing focus does not retarget an in-progress command.

Machine-produced executions retain the editing owner. A failed operation
invalidates geometry picks while leaving its commands available for recovery.
While sketching, changes from another view, imports, or execution settings
refresh the existing sketch actor through the legacy sketch-update path. The
adapter finishes any unfinished gesture before execution and restores the equipped
tool afterward. Selections survive when their defining source still identifies
them in the refreshed sketch; removed or ambiguous targets are cleared. If the
active sketch disappears, the machine leaves sketch mode.

During refresh, the manager cannot publish old tool edits over the shared document.
Incomplete syntax or a failed execution keeps the sketch session paused until a
valid edit executes successfully.
Outside sketch mode, a full external execution replaces the editing owner.
Reconnection, renderer switching, and view closure also retire it. Retirement
stops document publication, finishes sketch cleanup, and drains native work before
releasing resources.

Streamed sketch editing contributes a theme-colored tint below the Three.js
canvas and an opacity control in the lower-left corner through the
interaction-view facet. Local rendering does not register that contribution.
Theme changes update existing sketch graphics without another execution.

[`modeling/interactions.ts`](modeling/interactions.ts) exposes the machine's
current interaction to selection consumers and registry-contributed interaction
views. The machine owns entering and leaving that interaction. Independent
session construction is deferred; contributing a view does not create another
sketch controller. Published interaction state is read-only; entry and exit
requests go to its owner.

[ADR 0002](../../dev-docs/adr/0002-machine-backed-modeling-transition.md) explains
why the host reuses the machine and how independent tool contributions can
replace it incrementally.

The view serializes behavior replacement and waits for cleanup before acquiring
another implementation. A withdrawn provider's late acquisition is disposed
without publishing its controls. Replacing behavior retains the executor and
scene. Applications can compose `kclEditorsExtension` with an alternative
`modelingBehaviorService` provider instead of installing the default machine
provider. Interaction views and footer contributions remain separate facets.

## Camera commands

The [camera contribution](registry/cameraCommands.ts) registers standard views,
Zoom to fit, Reset view, and Center view on selection as commands with keymap
bindings.
Standard views use `v` followed by `1` through `6` (for example, `v` then `3`
is Front view). Fit and Reset also accept `v f` and `v r`, alongside
`mod+alt+f`, `mod+alt+x`, and `mod+alt+c` for Fit, Reset, and Center. Users can
remap these through the keymap settings. The
[shared camera definitions](../cameraViewCommands.ts) bundle the actions and defaults used by both shells; their camera menus display
the effective registered bindings, including remapping and unbinding.
The focused Modeling viewport supplies the target, so the commands use its current scene after a reconnect or renderer switch.
Text fields and other editor views do not activate that camera scope. The
command palette retains the viewport that launched it until submission or
dismissal. Closing the viewport removes its target registration.

## Sharing native execution

The shared executor currently saves source-capture work, including reading imports.
It does not eliminate native execution per view.
[`createKclRuntime`](execution/runtime.ts) creates a WASM context bound to one
engine connection. Execution builds that connection's scene, and its artifact
references address geometry in that scene. An independent streamed view needs
its own scene to render. Local views currently have the same requirement because
they also execute through a geometry-only engine connection.

[`createKclViewExecution`](modeling/viewExecution.ts) bridges that boundary: each
view executes the shared snapshot and retains its own native results and failures.
This accommodates the current engine integration; it is not a requirement that
future executors repeat all native computation for every presentation.

Sharing native execution would require:

1. A reusable geometry and artifact result that does not depend on the producing
   connection or borrow memory freed when its view closes. Its shared owner would
   need to retain it for all consuming views.
2. A way for independent engine connections to present that result, through scene
   installation or shared model references, including any mapping needed for
   connection-specific geometry references. A local-renderer path could instead
   consume reusable geometry directly; that would not by itself solve streaming.
3. A definition of which source and execution-setting revisions identify the same
   reusable result. View-specific presentation settings must remain independent.
4. Per-view camera, selection, and connection lifetimes. Reconnecting a view would
   present the current result in its replacement scene without rerunning healthy
   sibling views or discarding their interaction state.

With those capabilities, the bridge could consume shared native results and
coordinate their presentation. Deleting the bridge alone would not populate the
other connections' scenes. That separation is future work, not an API supplied
by this package today.

## Rendering

Both presentations use the application's `ConnectionManager` and camera controls:

- **Streamed:** the connection supplies video from the engine.
- **Local:** a geometry-only connection supplies native execution output to
  `LocalWebGPUSceneView` through `LocalRendererHost`.

Native execution uses `kclExecutionSettingsService`, the same composed policy
consumed by the legacy file route. The registry resolves it when execution inputs
are observed or a scene session is created, after registry setup.
[`scene/presentationPreferences.ts`](scene/presentationPreferences.ts) groups the camera,
appearance, local-renderer, and unit inputs by consumer. Renderer-only updates
leave camera controls and the streamed connection unchanged. Native execution and
export share a queue so disposal can wait for borrowed native memory. Rust decides when execution requires cache invalidation or graphics
settings to be reapplied.
Changing the renderer preference replaces the connection and native runtime in
existing Modeling views. Geometry-only mode is fixed when an engine connection
opens, so switching renderers requires a new connection. Each view keeps its
shared executor and full camera, including projection, and replays its retained requested
input in its replacement scene. Hidden or detached views release their
old scene immediately and open the replacement once their viewport has a usable
size. Repeated switches discard stale startup results and camera updates.

Each connection keeps its presentation fixed for its lifetime. The refresh policy
follows the intended renderer, and reconnects use that same choice. Restoring a
camera into a local scene also consumes initial framing so a delayed model load
cannot replace the saved viewpoint with zoom-to-fit.

The [scene boundary](scene/README.md) describes the shared host and legacy
adapters. Zoo-web-view remains the intended presentation integration; the
[scene-host ADR](../../dev-docs/adr/0001-app-owned-scene-host.md) records that
boundary and its ownership decisions.

## Selection

Each view owns geometry selection through `resource.selection`, scoped to its
current execution. Both renderers use the existing picking adapters. Opening a
command dialog gives its arguments a separate picking session; canceling leaves
the underlying view selection intact. Re-execution invalidates old geometry picks.
When the machine takes input ownership, `resource.selection.handoff()` detaches
its existing click listener and suspends its engine-selection updates. The
machine's engine subscriptions handle selection and hover instead. The selection
controller still supplies status controls with the current selection; clear and
filter actions delegate to the machine. A dialog picking session temporarily
handles scene picks, then restores the machine's selection display when it closes.
Late query replies and cleanup from a previous owner cannot reclaim input from a
new owner. See [the selection contract](scene/README.md#view-selection).

## View status

Each Modeling view has its own footer for screenshot capture, execution status,
measurement, physical analysis, selection, selection filtering, and file units.
Preparation and native execution are reported separately. These controls reuse
the file route's views through explicit scene inputs. Application
status, such as network health and updates, belongs to the project footer.

The [status-item facet](registry/contract.ts) lets extensions add controls to the
start or end of the footer, ordered within each side. Contributions receive the
owning `ModelingViewContext`; switching focus cannot redirect an open tool to
another view. Its scene access exposes queries, selection controls, and read-only
execution state; it excludes machine inputs and native disposal. Each view owns its measurement and analysis panels and closes them
when its mode context is released.

Geometry queries use the displayed scene and its execution-qualified selection.
With Automatically Render off, editing text or failing to capture new sources
can leave that geometry available but out of date. Measurement continues to use
that displayed model. Native re-execution, disconnection, scene replacement,
and closing the view invalidate pending query responses. File-unit changes are
editor transactions: they preserve undo history and request rendering after a
successful edit, matching the legacy units menu. They refuse to overwrite text
that changed while the operation was waiting for WASM.

The footer works without a modeling-machine host. Its assembly lives in
[`ModelingStatusBar`](modeling/ModelingStatusBar.tsx), and the default contributions
are listed in [`statusItems`](modeling/statusItems.ts).

## Legacy modeling adapters

The file route and project-owned Modeling views supply their dependencies through
these adapters. The existing machine and its tools remain responsible for
interaction behavior.

- [`bindModelingMachine`](../../machines/modelingMachineBinding.ts) publishes an
  actor's state, send function, and selection to its supplied owner. Rebinding
  removes the previous subscription; cleanup cannot clear a newer binding.
- [`ModelingMachineToolbar`](../../components/Toolbar/ModelingMachineToolbar.tsx)
  resolves the existing toolbar from supplied machine state, connection readiness,
  settings, and command definitions. The file route's `Toolbar` supplies those
  inputs and continues to use the shared `ToolbarView`.
- [`ClientSideSceneView`](../../clientSideScene/ClientSideSceneView.tsx) receives
  the scene's manager, settings, commands, and toolbar configuration. Its legacy
  wrapper supplies them from the app. Sketch rendering and input still use the
  existing scene and interaction code, including the shared viewport helpers.
- [`bindEngineConnectionSubscriptions`](scene/modelingMachineSubscriptions.ts)
  connects engine selection and hover events to a supplied machine. It reads the
  actor's current state through `getState`; disposal removes its subscriptions
  and prevents pending hover replies from updating the owner.
- [`NativeContextHost`](../rustContext/nativeHost.ts) lets `RustContext` borrow
  the scene runtime's native context and operation queue. The runtime alone frees
  it after queued work and delivered responses settle. Responses use a separate
  delivery path because they may unblock an operation waiting in that queue.

A view can supply command definitions and scopes through
[`ContextualCommandSource`](../commands/contextual.ts). The application command
service owns their registration, palette, and invocation. These adapters do not
create a command-bar actor for each view.

## Canonical document and history

[`createModelingDocumentAdapter`](machine/document.ts) lets `KclManager` keep its
existing CodeMirror listeners while editing a project-owned editor. The adapter
creates a private presentation of that editor's text. Changes go through the
editor's document and undo history, then update sibling views. Undo and redo from
the manager delegate to the same canonical history used by Code views.

Checkpoint effects retain an owner identity. The matching Modeling view can
restore its native checkpoint; sibling views receive the text change without
replaying another scene's checkpoint. A committed interactive edit also records
its before and after text, so undo remains usable after the native owner closes.
Retained history contains text, effects, and owner identities; it must not keep a
view, manager, actor, or native context alive. The
[editor update contract](../editors/README.md#atomic-document-updates) explains
how undo and redo reach observers as one update.

The adapter records machine-produced source in the runtime before publishing
changed text to the shared editor. That lets execution recognize the machine's
own edits and retain the active native editing session. Effect-only checkpoint
commits reuse the source already recorded during the edit.

A hosted manager borrows its scene and document instead of allocating or saving
another copy. `adoptExecution` supplies an already executed model and marks its
native project ready without opening it again. Late edits and adoption replies
cannot update a closed owner.

[`activateSceneEntityAtPoint`](scene/activateEntity.ts) shares the existing
sketch and annotation activation path between the legacy stream and a
machine-owned scene. The caller supplies the destination and input eligibility;
responses are ignored if the source, artifact graph, or eligibility changes.

## Code map

- `execution/`: source capture, native execution, and native input metadata.
- `scene/`: connection and renderer assembly, viewport presentation, and settings.
- `modeling/`: per-view sessions, snapshot consumption, and React presentation.
- `registry/`: composes KCL capabilities into editor views.

- [`registry/index.ts`](registry/index.ts): contributes KCL editing, Modeling, and Variables.
- [`project sources`](../projectSession/next/sources.ts): captures working documents
  and stored bytes for a specific project opening.
- [`execution/executor.ts`](execution/executor.ts): contributes shared source capture.
- [`modeling/viewExecution.ts`](modeling/viewExecution.ts): runs shared snapshots in one view's native session.
- [`modeling/session.ts`](modeling/session.ts): owns connection and presentation lifetime.
- [`execution/runtime.ts`](execution/runtime.ts): owns native KCL operations.
- [`scene/open.ts`](scene/open.ts): assembles a connection, runtime, camera, and renderer host.
- [`modeling/KclScene.tsx`](modeling/KclScene.tsx): renders the Modeling viewport.

## Explicit Render and freshness

The KCL registry owns automatic policy leases in mode contexts, separately from
React presentation. Multiple views share one source policy and retain independent
native execution policies. Automatically Render Off stops requests from source,
import, and execution-setting changes. It does not cancel a requested run, remove
geometry, or prevent connection recovery and renderer replacement from replaying
retained input. Re-enabling automatic rendering catches up to the newest source
before applying native settings, avoiding an intermediate render of older source.

The Stale badge marks a previously produced Modeling result that is out of date.
The contribution uses `editorTabIndicatorsFacet` and stays hidden during initial
loading. Code tabs and fresh sibling views do not show it. The registered
`kcl.render` command targets the focused editor, including its Code view when a
Modeling context has been acquired. Its default `mod+enter` binding uses the
existing keymap system and supports user remapping. `mod+s` remains reserved for
Save. Opening the command palette retains its originating editor until dismissal
or submission. Other documents are unaffected;
views sharing the requested editor consume the same new capture. Render also
wakes an idle streamed scene and restores its saved camera before presenting
the requested model.

Each view captures native settings when the shared source request is published,
before asynchronous file reads or pending native work can delay it. Later
preference changes leave that requested model out of date. Settings-only automatic
refreshes capture current settings without recapturing sources. The runtime
serializes configuration before its native queue; `refresh` replays the retained
request for recovery. Source-capture errors remain shared, while native errors
remain local to their scene.

Selection and modeling commands must distinguish an execution's geometry identity
from freshness relative to working text. Editing marks the displayed model stale;
actual native re-execution replaces geometry and invalidates its references.
