# KCL capabilities

This package connects KCL source code to the geometry it produces. It
provides syntax highlighting and language server support in Code, runs KCL
programs and displays the results in Modeling.

## Opening a KCL file

The [project session](../projectSession/index.ts) opens the file in an
[Editor](../editors/README.md). You can change the program by editing text
in Code or by picking geometry and using tools in Modeling. Both views
share the same text and undo history.

The [executor](../executors/README.md) runs the program when the text
changes unless you turn off Automatically Render in
[Settings](../settings/extensionSettings.ts).

## Ownership and lifetime

Two Areas can display the same document at different stages of execution.
Check which object owns the data you need before using it in a tool.

| Owner | Resources and responsibilities |
| --- | --- |
| Editor | Shared working text and undo history |
| Project source service | Project membership, working-document precedence, and captured file bytes |
| Shared executor | Source-capture requests, cancellation, and published snapshots |
| [Geometry extension](registry/geometry.ts) | Native evaluation requests, matching live results, and headless inspection of saved snapshots |
| Modeling view context | Interactive scene, camera, selection, and editing |
| Drawings | Sheet presentation from evaluated KCL variables |
| Variables view context | Executor lease, mock evaluation, and cancellation when input changes or the view closes |
| [Scene session](modeling/session.ts) | Connection startup, attachment, resizing, and recovery |
| [Native runtime](execution/runtime.ts) | Native model memory and the queue for execution, export, and disposal |

The geometry extension consumes the snapshots published by the editor executor.
[Linked local views](scene/localExecution.ts) share the geometry connection and
native execution for a capture of the same editor. Each viewport owns its camera,
selection handlers and modeling machine. Streamed views need separate connections
because the engine owns their cameras. Drawings can reuse the evaluated variables
of a matching full run.
Inspection queries the connection that produced the geometry and checks its
revision again before returning. A changed model, different file bytes, or
ambiguous visibility requires an independent run. Both read-only workflows
also work without an open Modeling view.

An interactive session opens its connection once the viewport has a usable size. Closing the
view releases its scene and executor lease. The last lease releases the shared
executor; explicitly shutting down an executor also closes its views' sessions.
Startup and execution have deadlines. If resources finish opening after
cancellation, they are released rather than attached to a closed view.

The native queue lets execution and export finish before disposal frees their
memory. Replies have a separate delivery path because a queued native operation
may be waiting for a reply. That path also drains before native memory is freed.

## Rendering

We offer two rendering modes for KCL modeling mode. Both rendering modes use the application's `ConnectionManager` and camera
controls. **Streamed rendering** receives video from the engine. **Local rendering**
uses a geometry-only engine connection and presents native output through
[LocalWebGPUSceneView](../../clientSideScene/localRenderer/LocalWebGPUSceneView.tsx)
and `LocalRendererHost`. The [scene guide](scene/README.md) covers the shared renderer hosts, viewport helpers, and legacy adapters.

Eventually we want to use our [`@kittycad/web-view`](https://github.com/KittyCAD/web-view) component to handle all rendering, engine connection management, and scene picking, but it doesn't yet support local rendering. 

## Engine connection behavior

Regardless of rendering mode, the KCL executor requires establishing a WebSocket connection to the Zoo Geometry Engine, our hosted proprietary CAD kernel, to send and receive commands from the interpreted KCL program. We have loading and failed UX states in the renderer views for establishing the engine connection. Network failures have a recovery retry budget, and our streaming renderer has an "idle mode" behavior to try to disconnect from the engine when not in use. We try to keep the user's editor state intact as we recover the engine connection, including the camera position and equipped tools like sketch mode tools.

## Modeling interactions

Two Modeling Areas can show the same KCL program. Each Area has its own
camera, selection and tool draft. Both edit the same document and share
its undo history. [ADR 0003](../../dev-docs/adr/0003-modeling-edits-and-interactions.md)
explains why a tool must check its proposed edit against the document and
the model it used.

The [Modeling host](machine/host.ts) sends geometry edits to the
[editor tools](#contributing-an-editor-tool). The older file route sends events to
`modelingMachine`, which calls the [legacy adapter](machine/legacyCodemods.ts).
Both paths use the same KCL transforms. The machine also tells the toolbar
which commands are available.

Use the [active interaction](modeling/interactions.ts) to read selection and
default-plane visibility. Sketch supplies these while picking or editing a
sketch. Modeling supplies them otherwise. During startup and teardown there
may be no active interaction. Calling `interactions.exit()` leaves Sketch and
keeps the view open.

The [project menu](registry/projectMenu.tsx) targets the last active Modeling
view in the project for Export and Make. If that view has closed, the menu
uses the only eligible view or asks the user to choose. Moving focus after
opening a command leaves its target unchanged.

An edit in Code, an import change or a change to execution settings can close
a sketch or dialog. The view waits for outstanding native edits to finish
before releasing the old model.

`interactions.exit()` asks Sketch to return to Modeling through the existing
machine's exit flow. A single local area edits its loaded model in place. A view
opened during that edit gets a complete model, which the editing area joins on
exit. When local areas already share a model, the editing area opens a separate
geometry connection and executes the current sources. Its partial executions
stay private while other areas render the shared document. On exit the area
retires the editing machine, releases the private runtime and opens a new
machine on the completed shared model. The viewport and editor stay mounted.
Behavior disposal retires that owner and drains its native work; disposing the
interaction observer only withdraws its context and contributed views.

## Contributing an editor tool

A tool declares its Area, title, input collector and refactoring ID on
[editor tools](../editors/tools/registry/contract.ts). Register its source planner
separately on `editorRefactorings`. One matching definition of each ID is
required. A local text tool needs only the snapshot. A planner that uses an
executor can declare a Plankton Service dependency and request facts for the
snapshot's Area, Editor and version. See the [list and slide examples](../editors/tools/tools.test.ts).

The Area owns one invocation at a time. Calling `tools.preview(id, input)`
returns a proposed change or an error. A review surface can display `before`
and `after` and then run the prepared `apply` Effect or call `cancel()`. Controls use
`run()` to apply immediately. A sibling Area can plan a different edit to the
same Editor. The first commit invalidates both old proposals, even after undo.
Closing the Area or Editor, a changed selection, losing write access or
replacing a required model also invalidates a proposal.

### Geometry and Sketch

The [geometry catalog](registry/geometryTools.ts) pairs each shared modeling
edit with a tool and a refactoring. For example, submitting Fillet passes the
selected edges and radius to the [planner](tools/geometry.ts). The planner
checks that the source and execution still match the dialog, then runs the
[same transform](../commandBarConfigs/modelingCommandCodemods.ts) as command
review. A new fillet needs an unambiguous solid edge. Editing an existing
fillet can reuse its stored tag.

The planner checks the proposed program with a mock execution, prints it and
parses it again. When a transform requests focus, the planner resolves paths
against that final program and converts ranges to UTF-16 for the Code view.
Delete and Named View leave focus alone. Annotation placement can query the
engine asynchronously, so the planner rechecks the model after the query.

Each [sketch tool](registry/sketchTools.ts) decides what to preview and when
to commit an edit. For example, [Line](sketch/line.ts) commits one segment at
a time. Canceling the next segment leaves the finished ones in the sketch.

The [sketch controller](sketch/controller.ts) waits for the active tool to
clear its draft before starting another tool. When you switch from Line to
Center Circle, the next click sets the circle’s center.

### Local actions and the language server

[The action encoder](../editors/tools/codeAction.ts) emits a `refactor.rewrite`
with a versioned `WorkspaceEdit.documentChanges` entry. The URI and version
belong to the local Area session. The generic LSP client and KCL server do
not receive these actions. The [server](../../../rust/kcl-language-server/src/lsp/kcl/mod.rs)
currently advertises quick fixes and reads suggestions from diagnostics.
A remote planner would need the synchronized workspace URI and version,
plus a pick resolved to a source location and execution identity. An engine
entity ID alone cannot identify a call site. A shared Rust planner could
consume the same resolved facts in Wasm and on the server.
