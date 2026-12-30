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

It's kind of impossible to talk about the core modeling user experience for KCL without acknowledging that we are in the midst of a rearchitecture of the app to provide more loosely-couped systems, especially around KCL interaction (see [ADR-002](../../dev-docs/adr/0002-machine-backed-modeling-transition.md)). To support that effort, the registry service `modelingBehaviorService` supplies a Modeling view's interaction implementation, hiding implementation details behind a minimal interface. The default
[machine provider](registry/machineBehavior.ts) uses `modelingMachine`, its sketch actors, and the existing toolbar and form dialogs.
Each view captures its provider when it opens and keeps that implementation until
it closes. Application composition can choose a different implementation for new
views; existing views do not switch providers. Closing during asynchronous setup
still disposes the setup result without publishing its controls.

`machineBehavior` is a port of our legacy systems for interacting with KCL, all brought over together to keep their tangled dependencies intact and working while we build a better system around them, in preparation for refactoring them to be smaller and simpler.

A ready owner publishes a current interaction context: Modeling by default, or
Sketch while acquiring or editing a sketch. Each context supplies selection and
default-plane visibility. Tools and status items use the view's selection facade,
which forwards reads and clearing to that context. No context means the owner is
not ready or has closed.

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

Changes from Code, imports, or execution settings retire the view’s editing owner
before a full runtime execution. This can close an active sketch or dialog.
Keeping a sketch open across those changes is separate follow-up work; native
operations still drain before the old editing owner releases its model.

The project menu uses each Modeling view’s existing Export and Make commands.
The menu remembers the last active Modeling view in the project when keyboard
focus moves elsewhere. If that view is unavailable, the command uses the sole
eligible view or asks which one to use. Closing a view clears its remembered
target, and changing focus leaves an open command bound to its original view.

## Reading evaluations and using live geometry

The KCL extension contributes two computations. `kcl.execution` captures the
entrypoint and working files. `kcl.evaluation` evaluates them under the KCL
execution policy. Access the latter through `editorGeometryService.evaluation`
so the dependency follows the installed KCL provider.

- For variables, await `context.requireResult(geometry.evaluation)` and handle
  the error case. A matching detached snapshot can satisfy the request.
  Neither the snapshot nor its solid IDs keep a connection alive.
- For edits and export, an Area calls `geometry.acquire(editor, onDispose)`.
  Use `view.access(result.model)` to obtain the matching program and guarded
  export operation. A computation without a pane can instead await
  `geometry.requireLive(context)`. This borrows the resource for the attempt,
  waits for the live revision and reads the same evaluation dependency.
  Keep live access local to the operation. Check `access.current()` again after
  asynchronous processing and before applying edits or downloading a file.

Both paths share the existing source and render policy. Opening another Area
does not request a stale model when automatic rendering is disabled. Render
code requests a fresh capture and can retry a failed run. Modeling retains
control of interactive sketch state. A scene with an editable draft cannot
serve other readers.
