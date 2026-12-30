# Separate Modeling interactions from edits to shared KCL

A Modeling Area collects input against the model it displays. An editor tool
uses that input to propose a change to the shared KCL program. The Editor
applies the change and records it in the document's undo history.

## Why the original decision changed

[ADR 0002](0002-machine-backed-modeling-transition.md) kept `modelingMachine`
and its sketch actors while each view took ownership of its scene. Reusing
the existing interactions let the team move the scene without redesigning
the tools at the same time.

Two Areas can now show the same Editor. Suppose a user picks an edge for
Fillet in one Area, then changes the program in another. The picked edge
may no longer exist in the updated model. The interaction machine can track
which edge the user picked. The Editor and the view that ran the program
know whether the pick still applies.

## Decision

Give each Modeling Area a session for selection and unfinished gestures.
Move the work of planning source edits out of `modelingMachine`. This lets
the view replace the machine without rewriting the KCL transforms.

Bind a proposed edit to the Editor revision it used. If the edit
depends on geometry, bind it to the execution that produced the geometry
as well. Check those dependencies again before applying the edit. If any
have changed, discard the proposal. A new edit needs a fresh plan.

This lets tools share the Editor's undo history while each Area manages
its own interactions. A tool can release its preview when the Area closes.
The user can still undo a committed edit in another view of the same Editor.
