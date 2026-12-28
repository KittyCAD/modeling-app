# Workspace arrangement and authoring

For the current contribution contract and responsive design guidance, see [Author an Area type](../../../docs/app/authoring-areas.md).

## Startup workspace

**User Settings → Layout → Startup workspace** lists the Workspaces available
to a Tab without a project. Settings saves the selected ID in
`settings.layout.startup_workspace`. **Automatic** clears that key and follows
the account rollout. If a saved definition is unavailable, Automatic applies
until the definition returns or the user changes the preference.

Workspaces captures the startup ID when the initial user settings read finishes.
Only a Tab that needs a default Workspace waits for that read. Later edits affect
the next launch. An explicit Workspace or resource takes precedence, and Back and
Forward restore the committed visit.

## Docs

Select **Docs** in any Area picker to browse Zoo guides, KCL references, CLI commands, API operations and FAQs. Enter opens the first search result. Back returns to the previous article or search. Each copy has its own history.

Zookeeper calls `docs.search` with a `query` and optional integer `offset` to search the bundled documentation. The command opens or reuses Docs in the current Workspace, shows the query and returns up to five excerpts with source URLs and a `next_offset` when more results exist. If an active interaction, layout constraint or user preference prevents showing the search, the results still arrive with `displayed: false`.

To show a result alongside chat, use `application.area` with `area_id` set to `docs`, `action` set to `open` and the result URL in `value`. Omit `value` to browse topics. The action reuses a visible reader, preferring the focused copy, and opens one if needed. Back restores the previous article or search. Chat Undo can reverse a layout change.

The reader and command load the same [bundled index](../docs/catalog.ts) on first use. Text search runs locally. Images, videos, interactive examples and live pricing rely on the website. API entries summarize operations and link to the full reference.

To refresh the snapshot, run `python3 scripts/sync-zoo-docs.py /path/to/website <website-revision>` from the modeling-app root with PyYAML and the app's npm dependencies installed. The website checkout needs the documentation submodule commit pinned by that revision. The script records both revisions in [sources.txt](../docs/sources.txt). It uses the app's Markdown parser in Node.js to store searchable plain text alongside each article's Markdown in [pages.jsonl](../docs/pages.jsonl).

## Interface shortcuts

The **Interface** panel on Home opens the API reference, token form, key list, request history or a setup guide in one Interface Tab. The shortcuts expand the selected Area or add it to the layout if missing. **Account Settings** and **Billing** share the Account Tab with **Manage Zoo account**.

The same shortcuts appear in Composer and the command palette. Type `mcp`, `cli` or `lsp` and select the matching command to see setup steps without sending a chat message. **Create an API token** opens the form and waits for you to generate the key.

## Account

Choose **Account** in the Workspace picker or **Manage Zoo account** in the user menu. The menu opens a separate Tab and focuses it on subsequent visits. The [Account and Billing Areas](../account/registry/index.ts) are global, so either can be added independently without opening a project.

**Account** edits profile details and email preferences. **Billing** shows the plan, credits, payment methods and invoices. Pay-as-you-go is always a personal preference.

- Individual users manage their own billing.
- Organization members can view the organization's plan and balance. They manage their personal payment methods and see their personal invoices. The API checks their personal account when they remove their last card.
- Organization admins manage the organization's plan and payment methods. They can switch between organization and personal invoices.

Adding a card, changing or canceling a plan, and reviewing account deletion open Zoo's website. Use **Refresh** in Billing after returning from the website.

## Browse projects in one Tab

A Project Tab selects a file within its project. A Workspace can use
`fileRules` to match that file by path, extension or language. An Area can still
require a file even though the Tab has Project scope.

For an older file-scoped layout, set `defaultScope` to `project` and replace
`file` in the Workspace’s `scopes` list if present. Keep the file rules and
Area scopes. [Personal definitions](library.ts) also need an ID that starts
with `user.project.` instead of `user.file.`. One invalid definition can
prevent the entire personal library from loading.
See the [shared layout example](../../../docs/app/examples/bracket/.zoo/workspaces/manufacturing-review.json).

A Workspace that supports `scopes: ['global', 'project']` can keep its layout
as the Tab moves from browsing to editing. Select a project in Projects to
populate Project Files, then select a file to show it in compatible Areas.

Selecting a project in Manufacture reuses a Manufacture Tab for that project
when one exists. Otherwise the current Tab opens the project. A Modeling Tab
for the same project keeps its file selection. A bare project link opens the
entrypoint. Use **Open in new Tab** in Project Files to share the document
buffers while keeping separate file selections and layouts.

See [Navigation](../../../docs/app/architecture.md#navigation) for how links
select a project, file or global resource.

To extend a global layout to projects, enable **Keep this Workspace
when selecting projects and files** in Workspace settings. An Area can supply
an `Unbound` component to show until the Tab has its required project or file.

## Lock an Area to a file

File Areas follow the selected file by default. Focus an Area to see its filename
and lock button in the header. Lock the Area to keep the file and its name
visible as you browse. Unlock to follow the current selection again. Moving or collapsing an Area preserves its lock.
Duplicating an Area copies the lock once, then each copy can be unlocked
independently. If the file disappears, unlock the Area to choose another file.

Locks belong to the live arrangement in a Tab. Switching Workspaces and returning
restores them. Closing the Tab, removing the Area, or changing its type releases
the lock. Saved and shared Workspace definitions exclude file locks.

## Configure an Area placement

Home uses the same Modeling Area as Design. It uses the workspace context to show a slim preview, including when you add the Area manually.

Use `updateLayout` and the arrangement’s `set` method to change a placement in an open Tab. The layout stores strings, finite numbers and booleans. Each file Area defines its settings type and parses saved values before using them. It reads `host.config?.value` in its binding so its commands and scene can react without reopening the document. Moving a placement keeps the settings. Changing the Area type clears them.

## What an edit preserves

A Tab supplies the resource binding and owns its live Workspace. The Workspace definition supplies the starting Layout. A user's saved arrangement applies to future Tabs, including for built-in Workspaces. Editing one Tab leaves other open Tabs alone.

| Operation | Expected result |
| --- | --- |
| Move or resize | Keep the placement ID, presentation, and resource binding. |
| Duplicate | Allocate a new placement ID and independent presentation. Share the underlying resource. |
| Collapse | Keep the placement and its size. A fully collapsed Split presents as a rail. |
| Change type | Keep the placement. Release the old type's presentation and bind the replacement. |
| Remove | Remove only the chosen placement. Preserve the Tab's project and Editor. |

Right-click an Area header to **Move or swap…**, **Duplicate to right**, **Duplicate below**, or **Close Area** when another placement remains. Closing an Area lets its neighbors fill the space in a row or column. In an interlocking group, drag a corner of an adjacent Area into the gap.

In Arrange mode, **Insert space to right** and **Insert space below** create a gap next to the Area. **Replace with empty space** keeps the placement and its size, substituting `workspace.empty`. Choose **Add Area** in a gap to fill it with the grouped picker. Use the adjacent **Remove space** button when the row or column can reclaim the space. Neighboring empty slots in a row or column merge automatically. The host mounts no resource in an empty slot. A missing contribution retains its original type ID so it can return.

## Shared interactions

Implement layout operations as ordinary functions on the Layout document. Header menus, keyboard commands, drag targets, and a dedicated **Arrange mode** should all invoke the same operations. Keep previews transient. A completed gesture makes one layout history entry. Cancel restores the previous arrangement. Document undo stays independent.

[WorkspaceShell](WorkspaceShell.tsx) keeps the app and workspace headers mounted across global, local and cloud selections. Home and Manufacture can each use a global Tab. A retained project in another Tab provides no controls to that global Tab. Header items that need a bound project declare `requires: projectHeaderControls`. The project controller supplies the session, active editor and model validity to those items through `ProjectHeaderSessionContext`. Previews with editing controls hidden omit that capability. Use `workspacePlacement` to choose a position in the second row.

The status bar sits below the tabs in every Workspace. It shows **Project › File** when a file is selected, the project name alone when no file is selected, or **Global** when there is no project. Hover over the filename to see its project-relative path. Select the filename to search and switch files in this tab. The picker follows **Show All Files** and leaves a collapsed Project Files Area closed. Choose **Reveal in Project Files** to open the Area and select the current file. Unlocked file Areas follow that selection. Hover over or focus an Area and use its lock to keep a different file open. Locked filenames stay visible.

**Back** and **Forward** stay beside **Arrange** in the workspace status bar. They follow the current Tab’s layout edits, including Zookeeper changes and explicit Workspace switches. In Arrange mode they step through the draft. **Done** adds one change to the Tab’s history and **Cancel** discards the draft.

Choose **Arrange** in the workspace status bar to edit the layout. Area content stays visible but inactive. Drag an Area by its body, name, or header to move it within the layout. Drop onto an empty space to fit the Area to that space and leave its previous slot empty. Hold Option or Alt to position an expanded Area at its current size where it fits. Drag a shared divider to resize neighbors together. Drag a corner to resize one Area independently.

Choose **Add Area** in the toolbar, then select an Area and choose a side of an existing Area or an empty space. You can also drag directly from the picker. Until you place the Area, Escape or **Cancel placement** leaves the draft unchanged.

To move without dragging in either mode, choose **Move or swap…**. Hover over a destination or use Tab to see its directional controls. Choose the center arrows to swap Areas. The toolbar names the moving Area. Press Escape or choose **Cancel move** there to stop. Use **Add Area**, **Back** and **Forward** in the toolbar. **Reset layout** restores the current Workspace’s default Areas and status bar as one undoable change. Choose **Done** to keep changes or **Cancel** to discard them. To pin an Area, choose **Pin to status bar** in its menu. Drag a status item to reorder it or move it to the other side of the bar.

## Where changes live

- [Layout edits](layoutEdits.ts) operate on stable placement IDs. [Area placement](AreaPlacement.tsx) moves a mounted body between slots so a move preserves component state. A duplicate gets a fresh ID.
- [Arrangements](layout.ts) keep up to 50 undo steps per open Workspace. The version 4 document stores the Split tree and both groups of status items under `zds.workspace.<id>`. If a contribution is missing, its pane stays in the saved layout. Other panes can still be edited and saved. Arrange shows the missing pane, and it returns in place when available.
- [Workspace settings](registry/settings.ts) store personal definitions in the user’s settings file under `[settings.layout]`. [The library](library.ts) checks names and layouts before saving. Renaming a definition keeps its ID. Edits to a personal Workspace stay in the current Tab until **Update default** saves the arrangement for future Tabs and resets.
- [Workspace contributions](registry/index.ts) give matching user file rules priority over automatic built-in matches. A compatible explicit choice wins. [Workspace settings](WorkspaceSettings.tsx) let users match any file, language, extension, or exact project-relative path.
- Navigation carries the Workspace ID. Other devices without that definition select a compatible fallback.

## Status items and Activity

The [status arrangement](status.ts) orders standalone items, linked companions, and floating launchers. A linked companion names a leaf, its expected type, and its scope. Moving the leaf preserves the link. Removing it or switching its type prunes the link in the same undo step. IDs are local to each arrangement, so a copied tree and its links can retain the same IDs. An unavailable provider leaves the configuration intact.

Contribute a compact presentation through [companionsFacet](registry/companions.ts). Read signals from the bound resource. A collapsed Area may never have mounted. The Area menu lists all matching companions. Global companions can opt into a floating launcher that renders the contributed Area without allocating a leaf.

[Activity](../activity/registry/index.ts) displays one notification history in the workspace status bar tray and in each Activity Area. Extensions and plugins [publish through the notification service](../notifications/README.md). Notification text stays out of Workspace definitions.

## Dragging

[Pointer capture](../dragging/pointer.ts) tracks one pointer. [Model-driven dragging](../dragging/README.md) chooses among the legal outcomes supplied by each feature. [Tab reordering](tabDrag.ts) measures the strip once. [Area placement](areaDrag.ts) evaluates possible Split trees as rectangles. Only the overlay subscribes to pointer movement. A canceled gesture leaves history untouched.

In **Arrange**, drag a corner inward to leave space or outward across empty space. The opposite edge stays put. A resize stops at another Area, a collapsed ribbon, or the workspace boundary. Drag the divider between occupied Areas to resize both. Focus an edge and use the arrow keys to resize by one grid step. Drop an Area into a gap to fill it. Hold Alt or Option to move it at its current size across empty space, even across Split boundaries. The preview follows the grab point and slides along occupied edges. If there is no room under the pointer, releasing leaves the layout unchanged. While dragging, Areas and collapsed ribbons stay in place. The blue highlight covers a whole Area for a swap or one half for a split. Release to apply the change or press Escape to cancel. Dividers snap to common proportions, nearby aligned dividers and, in Arrange mode, the square grid. Hold Alt or Option to bypass snapping. Most moves and resizes save ordinary Split weights. For an interlocking group that has no straight cut, the Split also saves fractional rectangles relative to its bounds.

## Share a Workspace with a Project

Open the [example Project](../../../docs/app/examples/bracket) and choose **Manufacturing Review**. Its [definition](../../../docs/app/examples/bracket/.zoo/workspaces/manufacturing-review.json) places Project Files beside Modeling and Code.

**Save to Project** creates a new `<uuid>.workspace.json` at the Project root. The [loader](projectDefinitions.ts) also accepts `.zoo/workspaces/*.json`. Commit the file alongside the design to share it. Keep the ID stable across renames. File rules use the same matching system as personal Workspaces. Project definitions cannot contribute executable code. Local layout edits use a storage key scoped to the Project and definition.

## Start a chat on Home

Home places Chats and Zookeeper above Design, Manufacturing and
Interface. The first time the empty composer opens, the Zoo logo draws in
before the Zookeeper welcome appears. Focus the prompt to skip the intro.
**Reduce motion** skips it automatically.

Choose **New project** or search for a writable project in the prompt.
Selecting an existing project previews its entrypoint beside the conversation
in the top row, leaving the three Areas below in place. Switching chats on the same Home tab preserves Area sizes, positions
and collapsed states across projects. Rotate, pan,
zoom, or select a face or edge to include in your prompt. Zookeeper can change
the model from the chat.

From the Modeling header on Home, choose **Feature Tree**, **Project Files** or
**KCL** to open a resizable Area in the same tab. **KCL** opens the Code Area.
In a narrow Modeling Area, open the **Modeling shortcuts** menu to find these actions.
Each shortcut reveals the existing Area if it is already open or collapsed.
Edits use the current project's normal permissions.

On Home, the Modeling toolbar starts fully collapsed. In a writable project,
the sketch icon stays dimmed while the model loads. Click it when ready to
show the compact toolbar.
Choose **Start Sketch** and pick a plane or face to open the sketch toolbar. Select an existing
sketch to use **Edit Sketch** instead. **Cancel Sketch** and **Exit Sketch**
return you to the preview. The Modeling Workspace has the full modeling toolbar.

On Home, select geometry to see up to three matching tools between **Start Sketch**
and **More**. In a sketch, the compact toolbar offers **Line**, **Corner Rectangle**
and **Center Circle**. Choose **More** to expand either toolbar or **Less** to return to
the compact row. Use the minus button to hide the toolbar and the sketch icon
in the Modeling header to bring it back.

Ask Zookeeper, “Let me draw rectangles alongside the circles in sketch001.”
Zookeeper opens the sketch on Home with **Corner Rectangle** selected.
Click two opposite corners. You can ask to switch tools, apply a constraint
to a selection, dimension geometry or exit the sketch from the same chat.

You can change **Reasoning effort** inside the prompt as you type. The
prompt starts at two lines. It grows to four on the Home welcome screen
and six in a conversation before scrolling.

When the conversation starts on Home, Design, Manufacturing and Interface
collapse into a horizontal strip to give the chat and preview more room.
Select a tab to expand that Area. Use the project picker to choose
**New project** and return to the Home dashboard.

The composer slides to the bottom when the conversation starts.
Messages and reasoning stay within the same column above it. With **Reduce
motion** enabled, the composer moves into place immediately.

With **New project** selected, **Send** opens the **Create project** form
below the prompt. Enter a title and check the units. If you have several
writable libraries, you can also change the destination. Confirm to create
the project and send the prompt. The conversation stays on Home. Zookeeper
can open Modeling when there is geometry to show or you ask for the viewer.
Cancel to keep the draft on Home without creating a project.
Home clears the draft once the new project's chat accepts the prompt.
If Zookeeper can't connect within 15 seconds, choose **Retry connection** in
the project you just created. Your prompt and attachments stay in that project.
Review the draft and choose **Send** when you're ready.
If the selected library becomes unavailable, choose another destination
and try again.

With a project selected, **New chat** in Chats and Zookeeper offers two choices.
Choose the current project to start or resume a draft in the same tab.
Choose **In a new project** to open a separate Design tab with a draft selected
in Chats. Choosing it again returns to that draft. **Send** opens the same
**Create project** form. Cancel keeps the draft. Confirming creates the project
in that Design tab and sends the first prompt.

Without a selected project, **New chat** opens the draft directly. Each project
has one first draft shared across Workspaces. **New project** has its own draft.

Before the first send, changing projects moves your draft to the selected
project if it has no draft. If it already has a draft, the picker restores
that draft and leaves yours in the original project.
After the first send, unsent replies stay with their conversation.

## Chats

**Recent** lists conversations by latest activity, with the project below each
prompt. Choose **By project** to see a project's conversations together.
Studio remembers your last choice for this account on this device when you
open Home or another project. Two open Chats Areas can still use different views.
Expand or collapse a project by selecting its name. Counts reflect loaded
chats or, during a search, matching chats.

Right-click a chat in either view or a project heading in **By project**
and choose **Open project in new design tab**. This opens a separate tab even if
the project is already open. The original tab keeps its chat and draft.

Choose **New chat** beside search, in the empty Chats list or in the Zookeeper
header. The selected **New chat** row shows the destination project and
**Draft** before you type. It appears first in **Recent** or under the
destination in **By project**. Leave it blank and it disappears when you
switch chats. Once you type or attach a file, **Resume draft** brings you
back to that prompt. Sending it turns the draft into a conversation.
Unsent replies stay with their original conversations.
Finish or stop work and resolve queued messages before starting another chat.

Chats expands Zookeeper if needed or adds it if missing. Use **Back** beside **Arrange** to reverse either layout change.

Move **Chats** independently of Zookeeper in Arrange. Search the loaded
chats by project or summary. Choose **Load older chats** to extend the list.
On Home, opening a chat switches the preview in place. In Modeling it focuses
an existing tab for the project or opens a new one, leaving the previous tab
open. Background agents keep working.

Following a conversation from Chats keeps the list open in the destination’s
default layout. Studio respects custom layouts and manual collapses.
Sending the first prompt on Home keeps Chats open if it was open, or folded
if it was folded. After a manual collapse, a badge
counts chats with unread responses, questions, or errors. A chat stays unread
while Zookeeper is hidden. Unread titles are bold. An unread reply shows a
dot, and a question or error shows its own indicator in that space. Hover
over a chat or focus it with the keyboard for its status and update time.

## Use the composer

The command-palette shortcut expands Zookeeper in place and focuses the composer.
If the composer is unavailable, including in a view-only project, the shortcut
opens the command palette.
Type the beginning of any word in a command name, such as `step` for **Export STEP**.
Click a suggestion to run it, or select it with Tab or an arrow key and press
Enter. Without a selection, Enter sends the prompt. Command dialogs open where
the suggestions appeared, below the composer or above it when space is tight.
Canceling a command keeps the original text.

Each conversation keeps its own draft. A **Draft** label marks unsent replies.
Draft text is saved locally per signed-in account. Files and screenshots stay in memory until reload or sign-out.
Signing out stops dictation and cancels any prompt still waiting for a project to open.
Switching Workspaces in a project keeps the conversation open. A Workspace
without Zookeeper gets a docked Area on entry. If you removed it, it returns
collapsed.

Use the microphone to dictate at the cursor. Stop to edit, or choose **Send**
to include the final words. Switching Workspaces while listening expands
Zookeeper and keeps recording. Collapsing Zookeeper or changing conversations
or projects while listening stops recording. Your text and attachments stay in
the original chat. Words that arrive after you leave are ignored.
Browsers use their speech recognition service where available. Desktop dictation
runs locally after an initial download of the English speech model (about 40 MB).

## Ask Zookeeper to arrange a Workspace

In a writable Project, open Zookeeper and try one of these requests.

- “Move Project Files on the left, Modeling in the center, and Code above Zookeeper on the right.”
- “Save this as a personal Workspace called Review and match it to .kcl files.”
- “Rename Review to Design Review and switch to it.”
- “Create a Global Workspace with Libraries and Activity side by side.”

A preview opens Arrange. Choose **Done** to keep it or **Cancel** to restore the previous layout. Area moves and status-bar pinning changes take effect immediately. Use **Back** beside **Arrange** to reverse them. Finish an existing draft before asking for another change. Creating or editing a personal definition saves it immediately. Switching Workspaces uses the active Tab. Deleting a personal definition and saving a new copy to the Project each ask for confirmation.

The [Workspace client commands](registry/clientCommands.ts) use the same Area choices as the header picker. Zookeeper starts with `workspaces.inspect` and uses the returned token for one change. If the Tab, file, layout, account, or personal library changes, Zookeeper must inspect again.

`workspaces.select` offers only Workspaces compatible with the current project or file. Use the header picker to leave a project preview for a global Workspace. Personal Workspace edits require Settings to be available.

## Give Zookeeper personal instructions

Go to **Settings → User → Zookeeper**. Expand **View default system prompt** to
read [Zoo's instructions](../zookeeper/defaultInstructions.md). Choose **Append
personal instructions** to keep Zoo's defaults and add your preferences, or
**Replace default system prompt** to write your own. Choose **Save instructions**.
**Use default system prompt** keeps your text available for later.

ZDS saves your text, prompt mode and proactive Workspace preference separately
for each Zoo account on this device. Signing out discards unsaved edits.
On desktop, choose **Show zookeeper.md in folder** to edit your account's file.
The browser keeps the text in local storage. ZDS leaves older instructions
without an account ID in place. To use them, copy them into your account's
Settings.

Changes apply to your next message in any project, including an existing chat.
If the file is missing or unreadable, ZDS warns you and uses Zoo's default. If
the file changes while you edit it in Settings, discard your draft to reload
the latest version.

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
Area actions. The composer, conversation replay and Chats show your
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
Sending a new prompt removes the previous request's **Continue** button.
Zookeeper gets a fresh view of the Workspace before continuing. A background
conversation cannot change the active tab.

Expand the actions below a reply to undo an individual change, or use **Undo
all** to reverse the available changes in order from newest to oldest. ZDS keeps
subsequent manual edits and reports changes it couldn't undo. The **Back**
and **Forward** buttons beside **Arrange** share the same layout history.
Undoing a change tells Zookeeper to avoid repeating it in this conversation
until you request it or use **Forward**. Layouts persist across reloads.
Layout history lasts for the session.

Each [Area contribution](areaAutomation.ts) can provide a placement hint,
lightweight view state, and actions for Zookeeper. Keep state free of file
contents and secrets. ZDS advertises actions for compatible closed Areas too.
For example, Project Files can reveal a file, Code can scroll to a line, and
Modeling can open Measure. Use the command palette for changes to project data.
