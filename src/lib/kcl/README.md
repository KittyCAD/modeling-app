# KCL capabilities

This package provides all capabilities related to KCL, our domain-specific language for CAD, to the ZDS app. This includes:
- editor extensions like LSP and syntax highlighting support
- an executor capability, which executes an entrypoint KCL file using the KCL interpreter and the selected modeling engine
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

## KCL engine selection

In Modeling, choose **Compare with other engine** in the status bar to view the same document in Zoo and [OpenCascade](../openCascade/README.md). Opening the Zoo pane starts a modeling connection. Both panes execute the same source snapshot. Orbit, pan or zoom in either pane to move both cameras. Choose **Unlink cameras** to inspect each model independently. **Close view** keeps the other pane open.

Each pane reports its execution time. The local renderer also shows solid, face and edge counts from the displayed GLB. Different counts can indicate different face splits even when the models look identical. Matching counts alone cannot establish geometric equivalence.

Use the engine selector in a pane to override **Settings → Modeling → KCL engine** for that view. Choose **Use default engine** to follow the setting again. The setting still controls Zookeeper’s modeling commands and the availability of Drawings. Changing focus leaves those services alone.

Engines contribute backends to `kclEnginesFacet`. Each Modeling view owns its native session, selection and camera. Entity IDs belong to the session that produced them.

## Zoo rendering

We offer two rendering modes for KCL modeling mode. Both rendering modes use the application's `ConnectionManager` and camera
controls. **Streamed rendering** receives video from the engine. **Local rendering**
uses a geometry-only engine connection and presents native output through
[LocalWebGPUSceneView](../../clientSideScene/localRenderer/LocalWebGPUSceneView.tsx)
and `LocalRendererHost`. The [scene guide](scene/README.md) covers the shared renderer hosts, viewport helpers, and legacy adapters.

Eventually we want to use our [`@kittycad/web-view`](https://github.com/KittyCAD/web-view) component to handle all rendering, engine connection management, and scene picking, but it doesn't yet support local rendering. 

## Engine connection behavior

In either Zoo rendering mode, execution requires establishing a WebSocket connection to the Zoo Geometry Engine, our hosted proprietary CAD kernel, to send and receive commands from the interpreted KCL program. We have loading and failed UX states in the renderer views for establishing the engine connection. Network failures have a recovery retry budget, and our streaming renderer has an "idle mode" behavior to try to disconnect from the engine when not in use. We try to keep the user's editor state intact as we recover the engine connection, including the camera position and equipped tools like sketch mode tools.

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
machine's exit flow. It keeps the manager, actor, and native editing lease alive.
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
