# Reuse modelingMachine while moving Modeling into editor views

Moving the file route's execution and scene ownership into independent editor views is already a substantial architecture change. For now, we're going to reuse a view-owned instance of `modelingMachine`, its sketch child actors, and the existing toolbar and dialogs for the initial transition. That lets us preserve the interaction flows as they exist today (aside from making them dependency-injection-based), and only review ownership changes without also having to review how all those classes and machines interact.

The new instance-able editor system remains the authority for source text, undo history, and persistence. Each Modeling view owns its engine connection, native model, manager through KclManager, and actors. The machine borrows those resources; it does not acquire any global singletons. *That's* the key change here.

While this ADR is meant to cut down migration scope by reusing our existing modeling systems as they are, I want to point to the future architecture I (@franknoirot) would like to see implemented:
1. `modelingMachine` should be decommissioned and replaced with independently-contributed tool definitions.
2. `sketchSolveMachine` should similarly be decommissioned. It can be a contributed "interaction mode" that has its own independently-contributed tool definitions by making "modeling" mode explicit in the same manner.
3. The modeling dialogs are spiritually very similar to the "editor views" of the broader layout and editor system, so I'd like to model them the same way. Dialogs have contributed editor views, with a base Code view, and the field form editor we have today is another contributed editor view. A mode switcher can be added to the bottom of the dialog, and future user-authored extensions can customize the editor view for dialogs as they want.

 I have draft branches for these three items, as follow-ups that are not blocking shipping the new architecture to users.

This refines the proof-of-concept scope in [ADR 0001](0001-app-owned-scene-host.md): the initial consumer reuses the broader legacy tool system instead of individually porting every tool.

## What the migration changes

The migration lets each Modeling view run the existing modeling system with its own resources. Two views can share a document and its undo history while using separate engine connections, native models, cameras, and selections. The work changes who supplies and owns those resources. The existing machines still decide how modeling operations and sketch tools behave.

External edits during sketching refresh the existing sketch actor. The adapter finishes the current gesture, executes the changed source, and uses the legacy sketch-update behavior to refresh the geometry. It restores the equipped tool and selections that can still be identified. Removed or ambiguous selection targets are cleared; deleting the active sketch ends sketch mode. Incomplete syntax or a failed execution pauses editing until a valid edit executes successfully. A full external execution outside sketch mode still replaces the manager and actor.

The view chooses its modeling implementation through the registry service `modelingBehaviorService`. The default provider creates a `KclManager` and modeling actor using the adapters in `src/lib/kcl/machine/`. It supplies the view with controls to render, the current selection, and an operation for closing its dialog. The view does not need to know which actor or manager implements those operations. Another provider can implement the same interface without constructing either one.

Commands still go through the application's shared command service. Focusing a Modeling view makes its commands available to the toolbar, command palette, and keymap. Once a dialog opens, it keeps targeting the view that opened it, even if focus moves elsewhere. There was a bit of work to be done to avoid duplicate modeling commands polluting the command pallette when a user has multiple modeling views open. This is a pattern we'll have to continue as we implement more modes.

Extensions such as status controls receive `ModelingViewContext`. That context provides access to the document, execution results, scene queries, selection, and current interaction. It does not expose a `KclManager` or modeling actor, or let an extension replace the scene or dispose its native context. The implementation selected through `modelingBehaviorService` receives the additional resources it needs from the view that owns them.

Sketching also exposes presentation contributions through `modelingInteractionViewsFacet`. For example, a contribution can show a tint and opacity control while a streamed sketch interaction is active. The machine still starts and ends sketch mode. This contribution point lets extensions add UI for an interaction; it does not yet let them replace the interaction itself.

## What still depends on the legacy systems

The toolbar, dialogs, and sketch graphics use shared React views with explicit dependencies. Some of those views still read machine state or call manager methods. Keeping those dependencies inside the machine-backed implementation allows the rest of the editor system to avoid them, but does not remove them.

Modeling operations still come from the machine's command definitions. Adding a new operation through an independent tool definition, or contributing a different editor for a dialog, remains follow-up work. The same is true of replacing a sketch child actor with an independent tool controller.

Reuse also does not establish parity for every operation. The machine adapter supplies project identity for export naming; Feature Tree integration still needs a project adapter. Selection correspondence between linked views is separate follow-up work. Those features need their own behavior checks before the new shell can claim to support them.

These remaining dependencies are acceptable for the initial migration because they preserve existing behavior while ownership changes. They should stay inside the legacy adapters. If an extension needs another operation, add a specific capability to the service that owns it instead of exposing the whole manager or actor.

## Replacing KclManager

`KclManager` combines document editing, execution state, and support for interactive tools. Those responsibilities can move separately. Replacing it with another object that has the same collection of methods would retain the coupling this migration is intended to remove.

### Document edits and undo history

The editor service already owns the shared document and its undo history, and the save capability owns persistence. The machine's document adapter connects the manager's editing operations to that shared document. It currently creates a hidden CodeMirror view because existing manager operations expect one.

Independent tools should submit editor transactions directly. Native checkpoint handling can remain in a dedicated history adapter, but history retained by the document must not keep a manager, actor, view, or native context alive. For example, undoing a completed sketch edit must still work after the Modeling view that made it has closed.

The hidden CodeMirror view can be removed when migrated operations no longer need `manager.editorView`, and their text changes and native edits participate correctly in shared undo/redo. Saving must continue to go through the save capability rather than `manager.writeToFile`.

### Execution and model queries

Parsing, evaluation, diagnostics, and the AST and artifact graph should be available through the executor and runtime services. The project/document layer supplies captured source files; the runtime serializes native calls through its queue. Tools should consume those results and operations without asking a manager to run a second execution.

The manager can delegate to these services first, allowing existing tools to keep working. Migrated tools can then use the services directly. Its execution responsibilities can be removed once both paths use the same source snapshots, execution results, and error recovery.

`KclManager` can leave the new Modeling view entirely when its remaining document, execution, and tool-support responsibilities have moved to those services. The legacy file route can continue using it while that route exists.

## Replacing the machines one interaction at a time

A multi-step interaction still needs to represent what the user is doing and what input is expected next. Start Sketch, for example, may need to wait for a plane, enter sketch editing, accept drawing gestures, and clean up on exit. Removing XState does not remove those steps or their cancellation rules.

The next step is to let an interaction definition contributed through the registry supply that behavior. The view would give it access to the current execution, scene input, and cleanup operations. A legacy adapter could supply the existing machine flow through the same interface while another contribution implements an independent interaction. An interaction-entry capability can be introduced with the first independent consumer. Existing Start/Edit Sketch actions use the machine commands.

Starting an independent interaction must not also start the legacy sketch child. It must acquire a single right to edit the native model and release it before another interaction starts. Cancellation, external re-execution, removing the contribution, and closing the view all need to finish its pending work and cleanup.

### Sketch tools

Port one complete tool before adding more. For Circle, extract the existing gesture behavior with explicit dependencies for scene input, snapping, native calls, temporary geometry, and committing an edit. Both the legacy actor and the independent tool should use that implementation during the transition.

Contribute the tool's definition and availability through the registry, and its shortcut through the existing scoped keymap system. Before retiring the actor's version, compare modifier keys, snapping, selection and hover, repeated circles, Escape at each step, tool switching, units, and cleanup while native work is pending. Streamed and local rendering should use the same tool behavior.

### Modeling commands and dialogs

An independent modeling operation needs a contributed definition that describes its arguments, when it is available, which execution it uses, and how to apply the edit. The toolbar and dialogs can then consume those definitions. A handler that delegates to the machine can serve as an intermediate adapter.

Adding a tool should require its definition, registration, and scoped keybinding, without adding a dispatch branch or machine state. Removing its contribution should remove its command and UI. Its handler must remain bound to the view that invoked it. Dialog editor contributions, including the proposed Form and Code views, can build on that separation.

`modelingMachine` can leave the new Modeling view after its remaining interactions and command handlers have replacements. That does not require removing XState from the entire application.

## Capabilities that should survive either implementation

Selection consumers should use the view's selection capability instead of interpreting actor states. Ordinary scene selection, dialog picking, and native sketch selection have different owners. A status control needs to read the active selection without knowing which of those systems produced it.

Linked-view correspondence is a further layer: it maps related code and geometry without changing their selections. Using a linked view to fill a command argument requires stricter rules. An ambiguous mapping or a target from an old execution must not silently populate the argument. These interfaces should work with either a machine-backed tool or an independent tool.

Scene geometry and input behavior should continue to be shared through adapters for `SceneEntities`, `SceneInfra`, and the existing React views. Controllers should own gesture steps, native scheduling, and document publication. React should render controls, attach DOM elements, and handle local widget focus. Unmounting and remounting those controls must not restart an operation or allocate another native model.

Project-dependent features need explicit adapters too. Files and source snapshots come from project services, and persistence comes from the save capability. Export and Feature Tree integration should use their own metadata, query, and picking interfaces. New tools should not need a fabricated legacy `Project` or a `ZdsProject` instance.

Per-view `ConnectionManager` ownership remains useful with either modeling implementation. Replacing it wholesale is outside this decision. The future zoo-web-view adapter described in [ADR 0001](0001-app-owned-scene-host.md) is also separate from replacing the managers and actors.

## Checking that the machines can be replaced later

The test for this architecture is whether the new services can operate without a manager or actor. Legacy adapters should depend on editor, execution, and scene services. Those services should not require a legacy adapter to exist.

When reviewing changes to the published interfaces in `src/lib/kcl/registry/contract.ts`, check whether a consumer can do its work without importing machine types. A new actor reference, XState snapshot, machine event type, or hidden CodeMirror access would give another consumer a dependency to remove later. Prefer an operation that describes what the consumer needs to do, such as reading selection or requesting a render.

Compare that public interface with the implementation in `machine/host.ts` and `machine/View.tsx`. The implementation may retain legacy details while it is in use. Those details should stay private to it. Shared toolbar, dialog, and Three.js extractions should preserve existing behavior so that changing ownership does not also require reviewing a new interaction design.

The registry tests already demonstrate that the Modeling view can use another behavior provider without installing the machine provider, and can remove it while keeping the scene alive. This shows that the view can select another implementation. It does not prove that an independent CAD tool has equivalent behavior. The first such tool needs to exercise this same configuration with its actual interaction flow.

For each replacement, check two views of one document, source and import edits, settings changes, pending native work, cancellation, and view closure. Check undo/redo after the originating view has closed. The selection controls, status items, and contributed interaction UI should keep working when the modeling implementation changes.
