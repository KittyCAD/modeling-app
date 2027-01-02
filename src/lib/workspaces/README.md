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

Send a prompt on Home to create a project and open its Zookeeper Area. The
prompt goes to that project once its Area is ready. Switching Tabs or hiding
the Area leaves the conversation with the open project. Closing the project
or signing out closes its connection.

Use **Stop** to interrupt a reply or **New chat** to start over. Project
Session groups local file edits from a reply so you can undo them together.

## Recent Chats

Open a recent conversation to return to its project. **Find chats in projects**
looks for older conversations recorded in project metadata. The personal
[recent list](../zookeeper/chats.ts) stores project references, conversation
IDs, titles and timestamps. Zookeeper loads the transcript when you reopen it.
