# KCL capabilities

This package provides all capabilities related to KCL, our domain-specific language for CAD, to the ZDS app. This includes:
- editor extensions like LSP and syntax highlighting support
- an executor capability, which executes an entrypoint KCL file using our KCL interpreter and a Zoo engine connection
- several editor views that depend on execution, most notably the "Modeling" scene view
KCL is our "main" language users work with in the app, so this package can be said to be the heart of what makes ZDS a CAD application.

## Dependencies

KCL execution and interaction really requires the whole app system to work together, so this is perhaps our most dependent package in the app. KCL execution relies heavily on [settings](../settings/extensionSettings.ts), the general [editors](../editors/README.md) extension, the general [executor](../executors/README.md) extension, and the [projectSession](../projectSession/index.ts) extension.

## User flow

The basic user story for the KCL extension is the same as all other file formats in KCL. A KCL file can be opened in the app, and our editor and executor capability systems match on it to wire up a CodeMirror editor and a KCL executor that triggers when the editor's contents change (unless the user has toggled the Automatically Render setting off). The user can interact with the the KCL visually by opening the file in the default "Modeling" editor view, which is editing the KCL code just via point-and-click interactions. Or they can open the code editor view, or any of a number of KCL editor views that we are making.

## Ownership and lifetime

Most of the architecture of this system is fixated on correcting problems with lifetime, ownership, and decoupling that were present in our initial architecture. Many KCL editors can be created for the same underlying file, and by default ZDS shares the same underlying editor for multiple editor views of the same editor. So what is shared and not between them is critical to ensure that KCL execution or user interaction never operate on blindly stale state.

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

A Modeling Area owns its scene, active interaction and tool invocation. The
Editor owns the source, undo history and persistence. Two Areas can share an
Editor while keeping separate camera positions, selections and tool drafts.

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
before releasing the old model. [ADR 0002](../../dev-docs/adr/0002-machine-backed-modeling-transition.md)
records the remaining dependencies and how they affect open dialogs.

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

### Contributing a sketch workflow

Contribute a [SketchTool](sketch/workflow.ts) to `sketchToolsFacet`. Choose a
unique ID beginning with `sketch.` and supply command metadata and an Effect
program. Plankton discovers contributions. The [view binding](machine/sketchWorkflow.ts)
provides the active [SketchSession](sketch/interaction.ts) to each invocation.
The file route uses the [built-in definitions](registry/sketchTools.ts).

For example, a tool that reads a point can start with this program.

```ts
import * as Effect from 'effect/Effect'
import { SketchSession } from '@src/lib/kcl/sketch/interaction'

const run = Effect.gen(function* () {
  const session = yield* SketchSession
  const pick = yield* session.pick({ kind: 'point' })
  if (pick.type !== 'add point') return
  // Use pick.data and pick.snapTarget here.
})
```

The pick kind determines the possible results. Escape and unequip are
ordinary inputs, so a tool can back up one stage on Escape. Removing the
active contribution requests unequip. Closing the view interrupts the fiber.
Register cleanup with `Effect.addFinalizer` inside `Effect.scoped` to cover
interruption as well as normal completion.

The [scene adapter](sketch/scenePicks.ts) releases listeners and drains pending
previews before the program receives a pick. Use `yield* nativeEdit(() => …)`
for a native edit. The runtime waits for it to settle before releasing the
model. Use `yield* session.discardDraft` to finish deleting a draft before
another pick or tool can reuse its IDs.

[Point](sketch/point.ts) and [Line](sketch/line.ts) show the single-pick and
multi-pick cases. Line records drafts separately from committed geometry.
Moving the pointer previews the endpoint. Confirming it publishes a checkpoint.
A subsequent move can start a connected line. Escape discards the current
draft first and leaves the tool on a second press. The
[controller](sketch/controller.ts) coordinates switching tools, selection
and sketch exit.

[Center Circle](sketch/circle.ts) and [Rectangle](sketch/rectangle.ts) use a
`preview` pick. Supply the draft IDs to exclude from snapping and a `move`
function that edits the draft. While the solver is busy the scene keeps the
latest pointer position. A click or cancellation discards queued moves and
waits for the current edit to finish. The tool commits the snapped click
coordinates even when the pointer never moved. Angled Rectangle keeps its
second point in a local variable while waiting for the third pick.

[Center Arc](sketch/centerArc.ts) filters grid snaps during its fixed-radius
sweep with `acceptsSnap`. [Three-Point Arc](sketch/threePointArc.ts) uses the
view’s WebAssembly module to calculate the circle through its three picks.
[Tangential Arc](sketch/tangentialArc.ts) begins with an `existingPoint` pick.
The same predicate controls hover feedback and click eligibility. The pick
returns the point ID and the scene graph that supplied it, so the tool can
resolve the tangent from the selected endpoint’s owner.

[Spline](sketch/spline.ts) previews the first two control points with a
temporary line. Moving after the second pick creates a draft curve.
Confirming a control point checkpoints the curve. Cancelling removes the
unconfirmed point or discards the draft if too few points remain.
Spline stays experimental.
The tool edits control points and does not add solver support for spline
geometry.

[Trim](sketch/trim.ts) collects a `stroke` in scene coordinates, spacing
samples in screen pixels. [Dimension](sketch/dimension.ts) and the
[constraint tools](sketch/constraints.ts) use the session’s selection
service. For custom input, yield an `interaction` stage. Its listener
receives a confirmation callback and an abort signal. Return a cleanup
function that releases scene callbacks and waits for any pending preview.

Declare `pickSegment` or `pickConstraint` to let the hover picker equip a
tool. Only Center Arc claims `pickSegment: 'Arc'`. The picker ignores
ambiguous matches and uses the current catalog, so removing a contribution
also removes its claim.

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
