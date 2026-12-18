# Workspace arrangement and authoring

For the current contribution contract and responsive design guidance, see [Author an Area type](../../../docs/app/authoring-areas.md).

## Docs

Select **Docs** in any Area picker to browse Zoo guides, KCL references, CLI commands, API operations and FAQs. Enter opens the first search result. Back returns to the previous article or search. Each copy has its own history.

Zookeeper calls `docs.search` with a `query` and optional integer `offset` to search the bundled documentation. The command opens or reuses Docs in the current Workspace, shows the query and returns up to five excerpts with source URLs and a `next_offset` when more results exist. If an active interaction, layout constraint or user preference prevents showing the search, the results still arrive with `displayed: false`.

To show a result alongside chat, use `application.area` with `area_id` set to `docs`, `action` set to `open` and the result URL in `value`. Omit `value` to browse topics. The action reuses a visible reader, preferring the focused copy, and opens one if needed. Back restores the previous article or search. Chat Undo can reverse a layout change.

The reader and command load the same [bundled index](../docs/catalog.ts) on first use. Text search runs locally. Images, videos, interactive examples and live pricing rely on the website. API entries summarize operations and link to the full reference.

To refresh the snapshot, run `python3 scripts/sync-zoo-docs.py /path/to/website <website-revision>` from the modeling-app root with PyYAML installed. The website checkout needs the documentation submodule commit pinned by that revision. The script records both revisions in [sources.txt](../docs/sources.txt).

## Interface shortcuts

The **Interface** panel on Home opens the API reference, token form, key list, request history or a setup guide in one Interface Tab. The shortcuts expand the selected Area or add it to the layout if missing. **Account Settings** and **Billing** share the Account Tab with **Manage Zoo account**.

The same shortcuts appear in Composer and the command palette. Type `mcp`, `cli` or `lsp` and select the matching command to see setup steps without sending a chat message. **Create an API token** opens the form and waits for you to generate the key.

## Account

Choose **Account** in the Workspace picker or **Manage Zoo account** in the user menu. The menu opens a separate Tab and focuses it on subsequent visits. The [Account and Billing Areas](../account/registry/index.ts) are global, so either can be added independently without opening a project.

**Account** edits profile details and email preferences. **Billing** shows the plan, credits, payment methods and invoices. Organization admins see organization billing and can switch the invoice list to personal invoices. Other users see their own billing. Pay-as-you-go is a user preference.

Adding a card, changing or canceling a plan, and reviewing account deletion open Zoo's website. Use **Refresh** in Billing after returning from the website.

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

Home places Recent Chats and Zookeeper above Design, Manufacturing and
Interface. The first time the empty composer opens, the Zoo logo draws in
before the Zookeeper welcome appears. Focus the prompt to skip the intro.
**Reduce motion** skips it automatically.

Choose **New project** or search for a writable project in the prompt.
Selecting an existing project previews its entrypoint beside the conversation
in the top row, leaving the three Areas below in place. Switching chats on the same Home tab preserves Area sizes, positions
and collapsed states across projects. Rotate, pan,
zoom, or select a face or edge to include in your prompt. Zookeeper can change
the model from the chat.

In a writable project, choose **Start Sketch** at the top of the Modeling
Area and pick a plane or face to open the sketch toolbar. Select an existing
sketch to use **Edit Sketch** instead. **Cancel Sketch** and **Exit Sketch**
return you to the preview. The Modeling Workspace has the full modeling toolbar.

On Home, choose **More** to expand the regular modeling toolbar in place. Choose
**Less** to collapse it. In the compact toolbar, selecting geometry brings
matching tools into the row between **Start Sketch** and **More**.

Ask Zookeeper, “Let me draw rectangles alongside the circles in sketch001.”
Zookeeper opens the sketch on Home with **Corner Rectangle** selected.
Click two opposite corners. You can ask to switch tools, apply a constraint
to a selection, dimension geometry or exit the sketch from the same chat.

You can change **Reasoning effort** inside the prompt as you type. The
prompt starts at two lines. It grows to four on the Home welcome screen
and six in a conversation before scrolling.

When the conversation starts on Home, Design, Manufacturing and Interface
collapse into a horizontal strip to give the chat and preview more room.
Select a tab to expand that Area. Starting a new chat brings back the
dashboard with its saved layout.

The composer slides to the bottom when the conversation starts.
Messages and reasoning stay within the same column above it. With **Reduce
motion** enabled, the composer moves into place immediately.

With **New project** selected, **Send** opens the **Create project** form
below the prompt. Enter a title and check the units. If you have several
writable libraries, you can also change the destination. Confirm to create
the project and send the prompt. The conversation stays on Home. Zookeeper
can open Modeling when there is geometry to show or you ask for the viewer.
Cancel to keep the draft on Home without creating a project.

Choose **New chat** in the Zookeeper header to return to **New project** on Home.
In Modeling, the project is locked and **New chat** starts a chat in that project.
Each project has one first draft shared across Workspaces. **New project** has
its own draft.

On Home, you can change projects at any time. Before the first send, changing
projects with text in the composer moves that draft and replaces the destination
draft. With an empty composer, the picker restores the destination draft.
After the first send, unsent replies stay with their conversation.

## Recent Chats

Choose **New chat in this workspace** beside search to keep working in this tab.
It starts a fresh chat in the current project and focuses the prompt, expanding
Zookeeper if needed. Unsent replies stay with their original conversations.
If there is no Zookeeper Area, it opens one on the right just for this tab.
When the list is empty, **New Chat** opens Home with its tools collapsed.

Move **Recent Chats** independently of Zookeeper in Arrange. Search the loaded
chats by project or summary. Choose **Load older chats** to extend the list.
On Home, opening a chat switches the preview in place. In Modeling it focuses
an existing tab for the project or opens a new one, leaving the previous tab
open. Background agents keep working.

Recent Chats starts open on the Home dashboard. In a project preview or
Modeling, it starts collapsed when empty. After a manual collapse, a badge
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

## Give Zookeeper personal instructions

Go to **Settings → User → Zookeeper**. Expand **View default system prompt** to
read [Zoo's instructions](../zookeeper/defaultInstructions.md). Choose **Append
personal instructions** to keep Zoo's defaults and add your preferences, or
**Replace default system prompt** to write your own. Choose **Save instructions**.
**Use default system prompt** keeps your text available for later.

On desktop, you can also edit `zookeeper.md` beside the app settings file.
The browser keeps the text in local storage. Changes apply to your next message
in any project, including an existing chat. If the file is missing or unreadable,
ZDS warns you and uses Zoo's default. If the file changes while you edit it in
Settings, discard your draft to reload the latest version.

For example, try “When explaining KCL, put Code beside Modeling. Use millimeters
unless the project specifies other units.” A direct request can override a
preference for one task. Use the project's `AGENTS.md` for project conventions.
It can suggest a layout, but it can't grant permission to change one.
Ask Zookeeper to remember a preference to review the proposed personal
instructions in full. You must approve the change before ZDS saves it.

ZDS sends the application controls and any active Zoo defaults in
[APP_USAGE.md](../zookeeper/APP_USAGE.md). When personal instructions are
enabled, ZDS sends them separately in `zookeeper.md` (up to 64 KiB). These files
may be stored with the conversation. Keep secrets out of your instructions.

The full 5,000 characters are available for your message. Zookeeper calls
`workspaces.inspect` to get the current layout, active tools and available
Area actions. The composer, conversation replay and Recent Chats show your
original prompt.

## Control Zookeeper's actions

Zookeeper can open a compatible Area, switch Workspaces, or show a tool. It can
reopen a closed Area. A manual collapse stays in effect until you ask to expand
the Area. Moving or closing Areas requires a direct request or standing permission
in your personal instructions. Disable **Allow proactive Workspace changes** to
require a direct request for all layout changes. Zookeeper can still show tools
and open Settings.

Ask to review a command before it runs, or provide just the inputs you know.
ZDS opens the normal form for missing inputs and keeps required confirmations.
Zookeeper can change supported display, editor, layout and modeling preferences
on request. For other preferences it opens Settings so you can make the change.

If you're using a tool, finish or cancel it and choose **Continue** in the chat.
Zookeeper gets a fresh view of the Workspace before continuing. A background
conversation cannot change the active tab.

Expand the actions below a reply to undo an individual change, or use **Undo
all** to reverse the available changes in order from newest to oldest. ZDS keeps
subsequent manual edits and reports changes it couldn't undo. Workspace Undo
and Redo share the same layout history. Undo also tells Zookeeper to avoid
repeating that change in this conversation until you request it or use Redo.
Layouts persist across reloads. Undo history lasts for the session.

Each [Area contribution](areaAutomation.ts) can provide a placement hint,
lightweight view state, and actions for Zookeeper. Keep state free of file
contents and secrets. ZDS advertises actions for compatible closed Areas too.
For example, Project Files can reveal a file, Code can scroll to a line, and
Modeling can open Measure. Use the command palette for changes to project data.
