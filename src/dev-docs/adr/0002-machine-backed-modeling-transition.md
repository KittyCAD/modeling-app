# Reuse modelingMachine while moving Modeling into editor views

Moving the file route's execution and scene ownership into independent editor views is already a substantial architecture change. For now, we're going to reuse a view-owned instance of `modelingMachine`, its sketch child actors, and the existing toolbar and dialogs for the initial transition. That lets us preserve the interaction flows as they exist today (aside from making them dependency-injection-based), and only review ownership changes without also having to review how all those classes and machines interact.

The new instance-able editor system remains the authority for source text, undo history, and persistence. Each Modeling view owns its engine connection, native model, manager through KclManager, and actors like modelingMachine. Those subsystems can continue to be "puppeted" by the new system so that we can migrate everything around them while leaving their complicated interlocking dependencies between each other intact as-is. After we get this new architecture out to users as the new base of the app, then we'll disintangle this subsystem.

While this ADR is meant to cut down migration scope by reusing our existing modeling systems as they are, I want to point to the future architecture I (@franknoirot) would like to see implemented:
1. `modelingMachine` should be decommissioned and replaced with independently-contributed tool definitions.
2. `sketchSolveMachine` should similarly be decommissioned. It can be a contributed "interaction mode" that has its own independently-contributed tool definitions by making "modeling" mode explicit in the same manner.
3. The modeling dialogs are spiritually very similar to the "editor views" of the broader layout and editor system, so I'd like to model them the same way. Dialogs have contributed editor views, with a base Code view, and the field form editor we have today is another contributed editor view. A mode switcher can be added to the bottom of the dialog, and future user-authored extensions can customize the editor view for dialogs as they want.

 I have draft branches for these three items, as follow-ups that are not blocking shipping the new architecture to users.

This refines the proof-of-concept scope in [ADR 0001](0001-app-owned-scene-host.md): the initial consumer reuses the broader legacy tool system instead of individually porting every tool.

## External changes during an interaction

For this migration, edits from another view and changes to imports or execution
settings retire the editing owner before executing again. An active sketch or
dialog can therefore close. The legacy file route can keep a sketch open during
some of these changes; preserving that behavior in independent views is a
separate follow-up. Native work must still finish before the retired owner
releases its model, regardless of whether interaction continuity is added.

> [ADR 0003](0003-modeling-edits-and-interactions.md) supersedes the decision
> to reuse `modelingMachine`. Each Modeling view now owns an interaction session.
