# KCL editors

This package provides KCL syntax in Code views and the Modeling and Variables
editor modes. These contributions are enabled by `zds_project_shell_refactor`.
Code views edit the shared document. Modeling views show executed geometry, and
Variables views evaluate the document's variables. Unsaved text and imported
buffers can be used by both.

## Shared documents, independent scenes

Views of the same editor share its working text and undo history. Modeling and
Variables views also acquire a shared executor. In this package, the executor's
output is a snapshot of source files: the requested document and the imports
needed to execute it. That snapshot includes unsaved edits. It contains no
scene-specific geometry or entity IDs.

Each Modeling view executes the snapshot in its own native WASM context and
engine connection. It owns that scene's geometry, camera, selections, and native
results. For example, one Code view and two Modeling views of the same editor
use two engine connections. The Code view does not open a connection. Closing
one Modeling view leaves the other view's camera and scene intact.

Variables views use the same source snapshots but evaluate them with KCL's mock
runtime, without an engine connection. This evaluation is separate from a
Modeling view's native state. The legacy Variables pane shares the
[Variables tree](variables/VariablesTree.tsx) and clipboard UI, but gets its values
from `KclManager`.

Sharing an executor is the application's default policy. Consumers can create
independent executors when they need separate execution requests or results.

## From a document to a model

The [KCL registry contribution](registry/index.ts) connects source capture,
execution, and presentation:

1. The [project source service](../projectSession/next/sources.ts) captures the
   entrypoint and imports. Open working documents take precedence over stored
   files. Their text is copied before asynchronous storage reads or file-type
   discovery, so later edits cannot change a request already being prepared. KCL
   supplies the supported import types; the project service decides which files
   belong to the project and how to read them.
2. The [shared executor](execution/executor.ts) publishes that source snapshot.
   Document, import, and project changes can make it stale. Automatic rendering
   or an explicit Render command requests a new snapshot. Storage updates enter
   through project and editor services before reaching execution.
3. Each view's [execution policy](modeling/executionPolicy.ts) passes completed
   snapshots to [its native execution owner](modeling/viewExecution.ts). Source
   capture can run while a connection opens, but native execution waits for that
   view's scene. Source-capture failures are shared; native execution results
   and failures belong to the individual view.
4. [KclScene](modeling/KclScene.tsx) attaches the existing scene to the viewport.
   Switching tabs or remounting React reattaches the session rather than opening
   another connection or resetting the camera.

The [executor guide](../executors/README.md) describes request scheduling and
output in more detail.

## Explicit Render and freshness

Automatically Render controls whether document, import, and execution-setting
changes request another render. When it is off, the displayed model stays in
place until Render is requested. A Modeling context requests its initial model
with either setting value. Turning automatic rendering back on catches up to
current source before applying newer execution settings.

The Stale tab indicator means a previously produced Modeling result is out of
date. It stays hidden during initial loading. Fresh sibling views and Code tabs
do not show it. Staleness is separate from progress: a view can still display and
query its previous geometry while a new request is being prepared.

The registered `kcl.render` command targets the focused editor. It also works
from that editor's Code view once a Modeling context has been acquired. Its
default binding is `mod+enter`, with remapping through the keymap settings.
`mod+s` remains Save. The command palette retains the editor that opened it until
submission or dismissal. Views sharing that editor consume the requested source
snapshot; other documents are unaffected.

Edits do not cancel an active source capture or native execution. Automatic
policies wait for active work to finish, then request the newest input. These
policies belong to the mode context, so React attachment does not control whether
requests run.

Each view captures native settings when a source request is published, before
file reads or pending native work can delay execution. Later settings changes
can make that result stale. A settings-only automatic refresh uses current
settings with the existing source snapshot, without reading the files again.
[Scene settings](scene/README.md#kcl-refresh-policy) explains how extensions declare
which settings require execution.

## Ownership and lifetime

| Owner | Resources and responsibilities |
| --- | --- |
| Editor | Shared working text and undo history |
| Project source service | Project membership, working-document precedence, and captured file bytes |
| Shared executor | Source-capture requests, cancellation, and published snapshots |
| Modeling view context | Executor lease, scene session, preferences, and observation of native results |
| Variables view context | Executor lease, mock evaluation, and cancellation when input changes or the view closes |
| [Scene session](modeling/session.ts) | Connection startup, attachment, resizing, and recovery |
| [Native runtime](execution/runtime.ts) | Native model memory and the queue for execution, export, and disposal |

A session opens its connection once the viewport has a usable size. Closing the
view releases its scene and executor lease. The last lease releases the shared
executor; explicitly shutting down an executor also closes its views' sessions.
Startup and execution have deadlines. If resources finish opening after
cancellation, they are released rather than attached to a closed view.

The native queue lets execution and export finish before disposal frees their
memory. Replies have a separate delivery path because a queued native operation
may be waiting for a reply. That path also drains before native memory is freed.

## Rendering

Both rendering modes use the application's `ConnectionManager` and camera
controls. Streamed rendering receives video from the engine. Local rendering
uses a geometry-only engine connection and presents native output through
[LocalWebGPUSceneView](../../clientSideScene/localRenderer/LocalWebGPUSceneView.tsx)
and `LocalRendererHost`.

Native execution uses `kclExecutionSettingsService`, also used by the legacy file
route. [Presentation preferences](scene/presentationPreferences.ts) apply camera,
appearance, local-renderer, and unit settings to their respective consumers.
Changing a local-renderer preference does not rerun camera setup or reconnect the
stream. Rust decides when execution requires cache invalidation or graphics
settings to be reapplied.

Changing the renderer setting replaces each affected view's connection and
native runtime. Geometry-only mode is fixed when a connection opens. The view
keeps its shared executor and camera, including projection, and executes its
retained input in the replacement scene. Hidden or detached views release the
old scene immediately and wait for a usable viewport before opening the new one.
Repeated switches discard superseded startup results. Restoring a camera also
satisfies initial framing, so a later model load cannot overwrite it with Zoom
to fit.

The [scene guide](scene/README.md) covers the shared renderer hosts, viewport
helpers, and legacy adapters. Zoo-web-view remains the intended presentation
integration; [ADR 0001](../../dev-docs/adr/0001-app-owned-scene-host.md) records that
boundary.

### Recovery and idle streams

Connection progress uses `Loading`. Failures display `ConnectionRecovery` with
a Reconnect action. Manual retry, unexpected transport closes, and browser
connectivity or focus recovery all operate on the affected session. They do not
reopen healthy sibling views or refresh the shared executor. Automatic recovery
has a bounded retry budget; terminal failures wait for manual retry. Reports
include the view, file, renderer, and connection diagnostics. A late failure from
an old connection cannot replace a newer attempt's state.

Recovery executes the scene's retained source snapshot. With automatic rendering
off, it also retains the snapshot's native settings, leaving newer edits
unrendered. With automatic rendering on, recovery uses current settings and the
source policy independently requests current document input. KCL execution
errors are reported separately from connection failures.

Streamed scenes honor the stream idle timeout. Input and execution postpone
idling; activity or Render wakes the scene. Its last synchronized camera pose
survives idle teardown and transient reconnects and is restored after execution.
Closing the view discards the pose. Local rendering is exempt from idle teardown.

## Modeling interactions

The registry service `modelingBehaviorService` supplies a Modeling view's
interaction implementation. The default
[machine provider](registry/machineBehavior.ts) uses `modelingMachine`, its sketch
actors, and the existing toolbar and form dialogs.

The [machine host](machine/host.ts) creates a private `KclManager` and actor for
the view's completed native model. They borrow the scene, connection, native
context, and operation queue. They do not allocate another renderer or native
model, or install another save listener, filesystem watcher, or settings observer.
The view consumes their controls, selection, and input policy without receiving
the manager or actor itself.

When focused, the view supplies its commands to the shared application command
service. This avoids duplicate palette entries for multiple Modeling views.
An open dialog keeps the view that opened it as its target when focus changes.
The application owns one command-bar actor.

The [project-metadata adapter](machine/projectMetadata.ts) captures the view's
project opening and follows title and entrypoint changes within it. It supplies
`LegacyProjectMetadata` to the manager and machine without constructing a legacy
project controller. Selecting another project cannot retarget that metadata.
Export naming follows the file route: root `main.kcl` uses the project title or
directory name, nested `main.kcl` uses its parent directory, and other files keep
their names. Supplying metadata does not give the private manager responsibility
for automatic project thumbnails.

### Refreshing an active interaction

The manager, actor, and associated bindings form the native model's editing
owner. Machine-produced executions retain that owner. A failed modeling operation
invalidates geometry picks while leaving commands available for recovery.

During sketching, external document edits, import changes, and execution-setting
changes use the [legacy sketch-refresh adapter](machine/refresh.ts). It finishes
an unfinished gesture before execution and restores the equipped tool afterward.
Selections survive when their defining source still identifies them; removed or
ambiguous targets are cleared. Deleting the active sketch leaves sketch mode.
Old tool cleanup cannot publish text over a newer shared document. Incomplete
syntax or failed execution pauses editing until a valid edit executes successfully.

Outside sketch mode, a full external execution replaces the editing owner.
Reconnecting, switching renderers, or closing the view also retires it. Retirement
stops document publication, finishes sketch cleanup, and drains native work before
releasing resources.

### Replacing the interaction implementation

Applications can compose `kclEditorsExtension` with another
`modelingBehaviorService` provider instead of installing the machine provider.
Without a provider, the view can still present its executed scene. Replacing a
provider waits for cleanup before acquiring its replacement, while retaining the
executor and scene. If an acquisition finishes after its provider was removed,
its resources are disposed without publishing its controls.

[Interaction state](modeling/interactions.ts) gives extensions read-only access to
the current interaction and routes exit requests to its owner. Start/Edit Sketch
continues to use the registered machine commands.
`modelingInteractionViewsFacet` adds UI to that interaction; it does not create
another sketch controller. For example, streamed sketch editing contributes a
theme-colored tint below the Three.js canvas and an opacity control in the
lower-left corner. Local rendering omits that contribution. Existing sketch
graphics follow theme changes without executing again.

Independent tools and interaction construction are described in
[ADR 0002](../../dev-docs/adr/0002-machine-backed-modeling-transition.md). The
interaction-view and status-item facets remain separate from the chosen behavior
provider.

## Selection

Extensions read and clear the active selection through `ModelingViewContext.selection`.
That interface works for ordinary geometry and native sketch selection without
requiring the consumer to inspect machine state. Selections retain the identity
of the scene or sketch session that owns them.

The scene's `resource.selection` controller manages geometry picks for a specific
execution. It also supports separate argument-picking sessions through
`beginPicking`: closing one leaves the ordinary view selection unchanged. A full
execution invalidates old geometry references. The sketch-refresh adapter can
restore valid selections against the updated sketch.

The default machine implementation takes over scene input through
`resource.selection.handoff()`. This suspends the controller's click listener and
engine-selection updates. The machine's existing subscriptions and dialog logic
then handle selection and hover. Status controls still use the shared selection
interface, with clear and filter actions delegated to the machine. A separate
argument-picking session can temporarily take scene picks and restore the
machine's selection display when it closes.

Replies and cleanup from an old owner cannot reclaim input from a replacement.
The [scene selection guide](scene/README.md#view-selection) describes these
contracts.

## Canonical document and history

The [document adapter](machine/document.ts) lets `KclManager` keep its CodeMirror
listeners while editing the shared document. It creates a private CodeMirror
view, sends accepted changes through the editor's document and undo history, and
receives changes from sibling views. The manager's Undo and Redo use the same
history as Code views.

Native checkpoint effects identify their editing owner. That owner's Modeling
view can restore the checkpoint; siblings receive the text change without
replaying another scene's checkpoint. A committed interactive edit also records
its before and after text, so undo remains usable after its native owner closes.
Retained history must not keep a view, manager, actor, or native context alive.
The [editor update contract](../editors/README.md#atomic-document-updates) explains
how observers receive completed undo and redo updates.

Before publishing machine-produced text, the adapter records it in the runtime.
The runtime can then recognize its own edits and retain the native editing
session. Checkpoint-only commits reuse the source recorded during the edit.
`adoptExecution` gives a manager an already executed model and prepares its native
project without opening it again. Late edits and adoption replies cannot update
a closed owner.

## View status

Each Modeling view has a footer for screenshot capture, execution status,
measurement, physical analysis, selection, selection filtering, and file units.
Source preparation and native execution are shown separately. These controls
reuse the file route's views with explicit scene inputs. Application-wide status,
such as network health and updates, belongs to the project footer.

Extensions contribute controls through `modelingStatusItemsFacet` in the
[view contract](registry/contract.ts). Each item specifies the start or end of the
footer and its order within that side. It receives its owning `ModelingViewContext`,
so switching focus cannot redirect an open tool to another view. Published scene
access includes queries, selection controls, and read-only execution state. It
excludes machine inputs and native disposal. Measurement and analysis panels
close with their owning mode context.

Measurement uses the displayed model even when newer text makes it stale.
Execution, disconnection, scene replacement, and view closure invalidate pending
query replies. File-unit changes are editor transactions: they preserve undo
history and explicitly request a render after a successful edit. They reject
results if the text changed while waiting for WASM.

The footer works without a machine provider. See
[ModelingStatusBar](modeling/ModelingStatusBar.tsx) for assembly and
[statusItems](modeling/statusItems.ts) for default contributions.

## Camera commands

[Camera contributions](registry/cameraCommands.ts) register standard views, Zoom
to fit, Reset view, and Center view on selection. They use the focused Modeling
viewport's current scene, including after a reconnect or renderer switch. Text
fields and other editor views do not activate that camera scope. The command
palette retains the viewport that opened it until submission or dismissal.
Closing the viewport removes its command target.

Standard views use `v` followed by `1` through `6`; `v` then `3` is Front view.
Fit and Reset also use `v f` and `v r`. The modifier bindings are `mod+alt+f` for
Fit, `mod+alt+x` for Reset, and `mod+alt+c` for Center. Users can remap or unbind
these in keymap settings. [Shared definitions](../cameraViewCommands.ts) supply
the actions and defaults for both project shells, and both camera menus show the
effective bindings.

## Shared legacy adapters

The file route and the machine-backed Modeling view supply their dependencies
to shared implementations:

- [bindModelingMachine](../../machines/modelingMachineBinding.ts) connects an
  actor's state, event sender, and selection to its owner. Rebinding removes the
  previous subscription, and old cleanup cannot clear a newer binding.
- [ModelingMachineToolbar](../../components/Toolbar/ModelingMachineToolbar.tsx)
  resolves toolbar controls from supplied machine state, connection readiness,
  settings, and command definitions. The file route's `Toolbar` supplies those
  inputs too; both render through `ToolbarView`.
- [ClientSideSceneView](../../clientSideScene/ClientSideSceneView.tsx) receives the
  scene's manager, settings, commands, and toolbar configuration. Its legacy
  wrapper supplies them from the app. Both use the existing sketch rendering,
  input, and viewport helpers.
- [Engine subscriptions](scene/modelingMachineSubscriptions.ts) connect selection
  and hover events to a supplied actor, read its current state when needed, and
  reject pending hover replies after disposal.
- [NativeContextHost](../rustContext/nativeHost.ts) lets `RustContext` use the
  runtime's native context and queue while leaving allocation and disposal with
  the runtime.

[ContextualCommandSource](../commands/contextual.ts) supplies a view's command
definitions and scopes to the application command service, which owns their
registration and invocation. [activateSceneEntityAtPoint](scene/activateEntity.ts)
shares sketch and annotation activation between the legacy stream and a
machine-owned scene. Its caller supplies the destination; replies are ignored if
the source, artifact graph, or input eligibility changes.

## Sharing native execution

The shared executor avoids repeating source capture, including import reads.
Native execution still happens for each Modeling view because execution builds
geometry in one engine connection, and its artifact references identify entities
in that scene. Local rendering also uses a geometry-only engine connection.
[createKclViewExecution](modeling/viewExecution.ts) connects the shared snapshot
to those per-view native executions.

Sharing native results would require a result that outlives the view that
produced it and can be presented in independent scenes. Streamed connections
would need a way to install or reference the shared geometry, including any
translation of scene-specific IDs. A local renderer could consume reusable
geometry directly, but that alone would not solve streaming.

Such a result would also need a defined identity based on source and execution
settings. Cameras, selections, connection recovery, and presentation preferences
would remain per view. Reconnecting one view would install the current result
without rerunning healthy siblings. Until those capabilities exist, removing the
per-view execution step would leave the other connections without geometry.

## Registry discovery

Importing the KCL contribution does not start the legacy app or initialize WASM.
The registry can discover editor modes and load the Modeling presentation before
native resources are available. Loading those modules does not create a scene;
the view context owns connection startup and native allocation. The machine
implementation is loaded when its behavior provider is acquired. Native file-type queries
use the supplied module through
[wasmFileExtensions](../../lang/wasmFileExtensions.ts), independently of WASM
startup helpers.
