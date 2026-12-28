# Separate Modeling Area edits from tool interactions

## Decision

The [initial scene design](0001-app-owned-scene-host.md) moved ownership of
execution and the scene into each editor view. Reusing the file route’s
interaction machine let the new views open existing dialogs and sketches
during that move. [Issue 16073](https://github.com/KittyCAD/modeling-app/issues/16073)
continues the separation by giving each Area its own tool invocations.

The Editor owns source text, history and persistence. The Area resolves a
tool and a refactoring through [two facets](../../lib/editors/tools/registry/contract.ts).
The tool collects input. The refactoring plans a versioned local code action.
Only the Editor applies the change. A change to the source, required execution
or installed contributions invalidates an outstanding proposal.

## Current boundaries

- **Modeling Area.** The [dialog adapter](../../lib/kcl/machine/host.ts)
  submits every shared modeling codemod through the
  [geometry catalog](../../lib/kcl/registry/geometryTools.ts). The transform
  reads execution facts and can query the engine for annotation placement.
  File units and experimental feature settings use source-only tools.
- **Dialog drafts.** An Area can mount [EditorDialogsHost](../../lib/editors/dialogs/EditorDialogsHost.tsx).
  Each tool invocation can open a temporary document. Contributed views and
  the code field edit the same draft. The collector parses the accepted draft
  before the refactoring runs. The [personal plugin adapter](../../lib/personalPlugins/registry/commands.tsx)
  renders choices on the host and sends only the selected callback to QuickJS.
  The development session still needs an application host.
- **Scene selection.** Each [SceneInfra](../../clientSideScene/sceneInfra.ts)
  owns its sketch entities. Select All uses the active view’s sketch geometry
  and skips drafts. Selection fields install their [picking filter](../../lib/selectionFilterUtils.ts)
  on the view and its engine connection. Closing a field restores the default filter.
- **Project shell.** The [router](../../Router.tsx) redirects old file links
  to the project shell. Its [editor loader](../../lib/projectSession/next/routeEditor.ts)
  opens a shared Editor. KCL registers its [language server](../../lib/kcl/registry/languageServer.ts)
  through Plankton. App startup and crash recovery work without an empty
  KCL editor. A background conversation receives WASM directly and can
  start before any Area opens.
- **Interaction lifetime.** Each Area captures its provider when it opens.
  The [view host](../../lib/kcl/machine/host.ts) binds the shared Editor
  and the executor's results to a [modeling controller](../../lib/kcl/modeling/controller.ts).
  The view owns the scene input subscription and releases it on close.
  [Checkpoint replay](../../lib/kcl/execution/checkpointReplay.ts) follows
  editor history only while the original sketch is active.
  The controller handles command availability and the transition into Sketch.
  Each [session](../../lib/kcl/modeling/sessionController.ts) publishes
  independent signals for selection, plane visibility and interaction state.
  Commands sent by subscribers wait until the current changes reach all
  observers. The session handles sketch exit and drains pending operations
  before the Area releases its native model.
- **Execution.** The [executor contribution](../../lib/kcl/execution/executor.ts)
  captures source and imports. The [view](../../lib/kcl/modeling/viewExecution.ts)
  executes that snapshot through its scene session. The [runtime](../../lib/kcl/execution/runtime.ts)
  owns native memory, the queue, parsed program, language version and file settings.
  It publishes the executed source alongside its result. A preview can change
  the parsed program while the last rendered source stays unchanged.
  The native session owns [checkpoint replay](../../lib/kcl/execution/checkpointReplay.ts)
  and invalidates pending recovery when the execution context changes.
- **Sketch edits.** The [document adapter](../../lib/kcl/machine/document.ts)
  keeps a local cursor and the last parseable text while the Editor owns
  history. KCL contributes [reversible checkpoints](../../lib/kcl/registry/checkpoints.ts)
  through `editorCapabilityFacet` so closing the Code view leaves undo and redo
  available. Each entry pairs two native checkpoint IDs. Plankton inverts
  the pair on undo. Only the binding that recorded it can replay it.
  When Code repairs an incomplete program, the interaction checks the
  document revision and sketch identity before publishing the result.
  The native program update
  executes the edit and creates a checkpoint in one call. On exit the lease
  rebuilds the scene without reopening the native project. Closing the view
  or editing again prevents a late rebuild from publishing stale results.
- **Sketch interaction.** The [sketch controller](../../lib/kcl/sketch/controller.ts)
  coordinates tool switching, default move and selection, and
  [commands on selected geometry](../../lib/kcl/sketch/selectionCommands.ts).
  The [sketch session](../../lib/kcl/sketch/session.ts) exposes the active
  tool, selected IDs, exit status and symmetry step through separate signals.
  It queues input received during a transition until the new tool is ready.
- **Sketch tools.** Plankton supplies the catalog. The
  [view binding](../../lib/kcl/machine/sketchWorkflow.ts) runs each equipped
  tool in an [Effect fiber](../../lib/kcl/sketch/interaction.ts). The fiber
  owns input listeners and draft cleanup. The controller waits for it to
  release the scene before switching tools or exiting the native sketch.

## Consequences

Exiting Sketch keeps the current execution available. External edits, changed
imports or new execution settings can instead retire the editing session and
close the active sketch or dialog. Native work drains before model release.
A dialog that survives a future execution change must keep its own draft,
resolve picks against the new model and request another pick when the source
location is ambiguous.

Closing a Modeling Area releases its native lease. The [shared history](../../lib/editors/historyReplay.ts)
retains the text before and after a gesture so undo and redo work after
the sketch closes. The [save extension](../../lib/save/registry/contract.ts)
and [project watcher](../../lib/projectSession/next/watchLocalFiles.ts)
coordinate disk changes for open Editors.

The [old project contract](../../lib/projectSession/project.ts) describes the
buffers and execution status that its remaining observers read. A Modeling
interaction is independent of that contract. The project shell owns
[history](../../lib/projectSession/next/history.ts), [save feedback](../../lib/save/SaveFeedback.tsx)
and [publishing](../../lib/publishing/projectSessionWorkflow.ts).

New tools should request the Editor, execution output or active Area directly.
For example, the [slicer command](../../registry/plugins/slicer/index.ts)
captures the originating Area's output when it opens. Its lifetime ends
when that document closes, even if another view shares the same file.

Modeling forms borrow expression evaluation, camera controls and scene picking
from their host. The application command bar continues to own review. Fields
read the originating view’s [input signal](../../lib/kcl/machine/dialogTarget.ts).
The [command service](../../lib/commands/commandBar.ts) assigns each opening a
key. React retains a failed draft and resets it when the same command reopens.
A dialog that acquires picks keeps that target while selection changes.

Every command contributes an [operation](../../lib/commands/operation.ts).
Preparation returns a lazy Effect. Commands with an encoded input schema
decode it before review. The [editor tools](../../lib/editors/tools/tools.ts)
prepare a versioned edit and check its target again at commit. The command
bar keeps the phase, draft and review messages in signals. Editing a field,
closing the dialog or replacing the command interrupts pending validation and
discards the prepared Effect. Confirming review runs the prepared Effect once.
Submitted work can finish after the palette closes. Callers without a dialog
can use `invoke` to compose decoding and execution in their own fiber.
The [camera commands](../../lib/kcl/registry/cameraCommands.ts) expose the live
scene identity so a caller can check the target between movements.

Replacing the provider affects newly opened Areas. Existing Areas retain
their original provider until disposal.
