# Separate Modeling Area edits from the interaction machine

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
- **File route.** Existing callers send machine events and query command
  availability. One [legacy invocation](../../lib/kcl/machine/legacyCodemods.ts)
  runs the same transforms for that route.
- **Interaction lifetime.** Each Area captures its provider when it opens.
  The [installed provider](../../lib/kcl/registry/machineBehavior.ts) still
  creates a KclManager and modelingMachine. They supply dialog arguments,
  review and toolbar state. The
  [sketch controller](../../lib/kcl/sketch/controller.ts)
  coordinates tool switching, default move and selection, and
  [commands on selected geometry](../../lib/kcl/sketch/selectionCommands.ts).
  The [XState adapter](../../machines/sketchSolve/sketchSolveDiagram.ts)
  exposes its snapshots to modelingMachine and existing UI subscribers.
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

The remaining migration includes independent dialog views for form and code
input and moving execution and editing duties out of KclManager. Replacing
the provider affects newly opened Areas. Existing Areas retain their
original provider until disposal.
