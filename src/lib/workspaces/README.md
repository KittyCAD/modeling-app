# Workspace arrangement and authoring

For the current contribution contract and responsive design guidance, see [Author an Area type](../../../docs/app/authoring-areas.md).

## What an edit preserves

A Tab supplies the resource binding and owns its live Workspace. The Workspace definition supplies the starting Layout. A user's saved arrangement applies to future Tabs, including for built-in Workspaces. Editing one Tab leaves other open Tabs alone.

| Operation | Expected result |
| --- | --- |
| Move or resize | Keep the placement ID, presentation, and resource binding. |
| Duplicate | Allocate a new placement ID and independent presentation. Share the underlying resource. |
| Collapse | Keep the placement and its size. A fully collapsed Split presents as a rail. |
| Change type | Keep the placement. Release the old type's presentation and bind the replacement. |
| Remove | Remove only the chosen placement. Preserve the Tab's project and Editor. |

**Clear Area** replaces a placement with `workspace.empty`. It keeps its size and shows **Add Area** during arrangement. The host mounts no resource in that position. **Remove Area** reclaims the space. A missing contribution retains its original type ID so it can return.

## Shared interactions

Implement layout operations as ordinary functions on the Layout document. Header menus, keyboard commands, drag targets, and a dedicated **Arrange mode** should all invoke the same operations. Keep previews transient. A completed gesture makes one layout history entry. Cancel restores the previous arrangement. Document undo stays independent.

Make header visibility a user setting shared by all Areas. Default to **Always visible**. With **Reveal near top**, the host reveals the header as the pointer approaches the top edge without pushing the body down. Keep it visible while it has focus, a picker or menu is open, or a drag is underway. Reveal on keyboard focus and provide a touch target on devices without hover. Keep rail controls reachable in either setting.

Arrange mode should expose headers, placement handles, and valid destinations together. Users should be able to discover how to arrange the whole Workspace without opening each Area's menu. Restore the user's header preference on exit. Defer moves across Tabs until binding and ownership rules cover them.

## Where changes live

- [Layout edits](layoutEdits.ts) operate on stable placement IDs. [Area placement](AreaPlacement.tsx) moves a mounted body between slots so a move preserves component state. A duplicate gets a fresh ID.
- [Arrangements](layout.ts) keep up to 50 undo steps per open Workspace. The version 4 document stores the Split tree and both groups of status items under `zds.workspace.<id>`. If a saved contribution is missing, the Tab can still change its layout without overwriting the saved tree.
- [The library](library.ts) stores user definitions under `zds.workspaceLibrary`. Renaming a definition keeps its ID. **Update default** replaces its reset target. Editing an arrangement affects future Tabs independently of the reset target.
- [Workspace contributions](registry/index.ts) give matching user file rules priority over automatic built-in matches. A compatible explicit choice wins. [Workspace settings](WorkspaceSettings.tsx) let users match any file, language, extension, or exact project-relative path. User Settings under Layout controls the visibility of Area headers and the status bar.
- Navigation carries the Workspace ID. Other devices without that definition select a compatible fallback.

## Status items and Activity

The [status arrangement](status.ts) orders standalone items, linked companions, and floating launchers. A linked companion names a leaf, its expected type, and its scope. Moving the leaf preserves the link. Removing it or switching its type prunes the link in the same undo step. IDs are local to each arrangement, so a copied tree and its links can retain the same IDs. An unavailable provider leaves the configuration intact.

Contribute a compact presentation through [companionsFacet](registry/companions.ts). Read signals from the bound resource. A collapsed Area may never have mounted. The first matching contribution handles a header drag, and the Area menu lists all matching companions. Global companions can opt into a floating launcher that renders the contributed Area without allocating a leaf.

[Activity](../activity/registry/index.ts) shares one history across the tray and every Activity Area. [ActivityCapture](../activity/ActivityCapture.tsx) records completed text notifications. The latest 100 entries stay local to the signed-in account. Notification content never enters a Workspace definition.

## Dragging

[Pointer gestures](../dragging/gesture.ts) capture a single pointer and choose among candidate results. Each feature supplies candidates, a preview, cleanup, and a commit. Tab reordering measures the strip once. [Area dragging](dragLayout.tsx) evaluates possible Split trees as rectangles. Only the overlay subscribes to pointer movement. A canceled gesture leaves history untouched.

Pull the lower-right corner inward to create space. Move an Area within a Split whose other children are empty to reposition it freely. Crossing into another occupied Area previews a swap or insertion. Dividers snap to common proportions, nearby aligned dividers and, in Arrange mode, the square grid. Hold Alt or Option to bypass snapping. Only Split weights persist.

## Share a Workspace with a Project

Open the [example Project](../../../docs/app/examples/bracket) and choose **Manufacturing Review**. Its [definition](../../../docs/app/examples/bracket/.zoo/workspaces/manufacturing-review.json) places Project Files beside Modeling and Code.

**Save to Project** creates a new `<uuid>.workspace.json` at the Project root. The [loader](projectDefinitions.ts) also accepts `.zoo/workspaces/*.json`. Commit the file alongside the design to share it. Keep the ID stable across renames. File rules use the same matching system as personal Workspaces. Project definitions cannot contribute executable code. Local layout edits use a storage key scoped to the Project and definition.

## Start a chat on Home

Choose **New project** or search for a writable project below the prompt.
Selecting a project opens its entrypoint beside the conversation. Rotate, pan,
zoom, or select a face or edge to include in your prompt. Zookeeper can change
the model from the chat. Use the Modeling Workspace for direct edits.

You can change **Reasoning effort** inside the prompt as you type. In a
full-size Area, the focused prompt starts at two lines, grows to three,
then scrolls.

With **New project** selected, **Send** opens the **Create project** form
below the prompt. Enter a title and check the units. If you have several
writable libraries, you can also change the destination. Confirm to create
the project, open its preview, and send the prompt. Cancel to keep the draft
on Home without creating a project.

Choose **New** beside the project picker to return to **New project** on Home.
In Modeling, the project is locked and **New** starts a chat in that project.
Each project has one first draft shared across Workspaces. **New project** has
its own draft.

On Home, you can change projects at any time. Before the first send, changing
projects with text in the composer moves that draft and replaces the destination
draft. With an empty composer, the picker restores the destination draft.
After the first send, unsent replies stay with their conversation.

## Recent Chats

Choose **New chat** at the top of the list to open the **New project** draft
on Home from any Workspace.

Move **Recent Chats** independently of Zookeeper in Arrange. Search the loaded
chats by project or summary. Choose **Load older chats** to extend the list.
On Home, opening a chat switches the preview in place. In Modeling it focuses
an existing tab for the project or opens a new one, leaving the previous tab
open. Background agents keep working.

Recent Chats starts collapsed when empty. After a manual collapse, a badge
counts chats with unread responses, questions, or errors. Opening a chat
clears its unread dot and bold title. Progress updates change only the status
indicator.

## Use the composer

The command-palette shortcut expands Zookeeper in place and focuses the composer.
Type the beginning of any word in a command name, such as `step` for **Export STEP**.
Click a suggestion to run it, or select it with Tab or an arrow key and press
Enter. Without a selection, Enter sends the prompt. Command dialogs open where
the suggestions appeared, below the composer or above it when space is tight.
Canceling a command keeps the original text.

Each conversation keeps its own draft. A draft icon appears beside the conversation.
Draft text is saved locally per signed-in account. Files and screenshots stay in memory until reload or sign-out.
Switching Workspaces in a project keeps the conversation open. A Workspace
without Zookeeper gets a docked Area on entry. If you removed it, it returns
collapsed.

Use the microphone to dictate at the cursor. Stop to edit, or choose **Send**
to include the final words. Switching Workspaces while listening expands
Zookeeper and keeps recording. Collapsing Zookeeper or changing conversations
or projects while listening stops recording and clears the entire draft.
Browsers use their speech recognition service where available. Desktop dictation
runs locally after an initial download of the English speech model (about 40 MB).

## Ask Zookeeper to arrange a Workspace

In a writable Project, open Zookeeper and try one of these requests.

- “Move Project Files on the left, Modeling in the center, and Code above Zookeeper on the right.”
- “Save this as a personal Workspace called Review and match it to .kcl files.”
- “Rename Review to Design Review and switch to it.”
- “Create a Global Workspace with Libraries and Activity side by side.”

Area moves and status-bar pinning changes take effect immediately. Use Workspace Undo to reverse them. Finish an existing draft before asking for another change. Creating or editing a personal definition saves it immediately. Switching Workspaces uses the active Tab. Deleting a personal definition and saving a new copy to the Project each ask for confirmation.

The [Workspace client commands](registry/clientCommands.ts) use the same Area choices as the header picker. Zookeeper starts with `workspaces.inspect` and uses the returned token for one change. If the Tab, file, layout, account, or personal library changes, Zookeeper must inspect again.
