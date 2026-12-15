# Workspace arrangement and authoring plan

For the current contribution contract and responsive design guidance, see [Author an Area type](../../../docs/app/authoring-areas.md). The decisions below guide upcoming work.

## What an edit preserves

A Tab supplies the resource binding and owns its live Workspace. The Workspace definition supplies the starting Layout. A user's saved arrangement applies to future Tabs, including for built-in Workspaces. Editing one Tab leaves other open Tabs alone.

| Operation | Expected result |
| --- | --- |
| Move or resize | Keep the placement ID, presentation, and resource binding. |
| Duplicate | Allocate a new placement ID and independent presentation. Share the underlying resource. |
| Collapse | Keep the placement and its size. A fully collapsed Split presents as a rail. |
| Change type | Keep the placement. Release the old type's presentation and bind the replacement. |
| Remove | Remove only the chosen placement. Preserve the Tab's project and Editor. |

Reserve space in the model for an **intentionally empty Area**. It may occupy a position and carry a size without a selected type. Keep its representation and interactions open for design. Avoid normalization rules that discard a placement just because it has no rendered content. A missing plugin, a collapsed Area, and an Area with no data are also distinct states. Cover these distinctions before pruning or merging Splits.

## Shared interactions

Implement layout operations as ordinary functions on the Layout document. Header menus, keyboard commands, drag targets, and a dedicated **Arrange mode** should all invoke the same operations. Keep previews transient. A completed gesture makes one layout history entry. Cancel restores the previous arrangement. Document undo stays independent.

Make header visibility a user setting shared by all Areas. Default to **Always visible**. With **Reveal near top**, the host reveals the header as the pointer approaches the top edge without pushing the body down. Keep it visible while it has focus, a picker or menu is open, or a drag is underway. Reveal on keyboard focus and provide a touch target on devices without hover. Keep rail controls reachable in either setting.

Arrange mode should expose headers, placement handles, and valid destinations together. Users should be able to discover how to arrange the whole Workspace without opening each Area's menu. Restore the user's header preference on exit. Defer moves across Tabs until binding and ownership rules cover them.

## Implementation order

1. Move feature-specific registrations and availability checks to their owners. Resolve Global, Project, and File contexts from the Tab. Retain Area presentations by placement ID through reparenting.
2. Parse and save arbitrary Split trees independently of preset shape. Preserve unknown contributions and unsupported documents. Test moves, duplication, collapse, and restoration against nested trees.
3. Expose the shared edit operations through commands and header controls. Add the header preference, drag previews, and Arrange mode on that foundation.
4. Start with a user-level Workspace library and declarative matching rules. Support creating a Workspace from the current arrangement, naming it, and resetting to its default. Keep stable IDs across renames. Defer Project-provided definitions.
5. Resolve saved Workspace choices through navigation. Keep local arrangement details out of ordinary links.
