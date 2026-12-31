# Personal plugins

See [Plugin authoring checks](quality.md) for the diagnostic model and trust boundaries.

A personal plugin can add a command to ZDS. Treat its source as untrusted,
even when the user wrote it, installed it before, or recognizes its name.
The author can choose a command title and request access. ZDS decides which
operations the command can perform.

On web or desktop, sign in and enable **Personal Plugins** in **Settings > Plugins**.
Installed plugins appear above the built-in list. Use the switch to turn one
on or off. Expand **Manage access and installation** to review permissions or
uninstall a plugin. Snapshot files stay in the current browser profile or
desktop app. Each account has its own installations and grants in each
environment. Opening a project gives its files no permission to run.

[Keeping design data local](../../dev-docs/adr/0002-personal-contributions-and-authority.md#keeping-design-data-local)
explains how the runtime limits communication and what a future plugin editor
must enforce before it can receive model data.

## Follow one command

The [Hello plugin](examples/hello.zds.ts) registers a command that displays a
notification. Registering the command and displaying the notification require
different checks.

1. [Read the request](metadata.ts). ZDS reads literal metadata from the syntax
   tree. Importing the module to ask which permissions it needs would let it run
   code before review. The [compiler](source.ts) keeps the original source and
   the parsed request together. The plugin cannot gain access by changing its
   metadata at runtime.
2. [Record approval](permissions.ts). The author requests `ui.notify`. ZDS
   checks that it supports the request and the user approved it. ZDS assigns
   the installation an ID and saves grants under that ID. Anyone can copy the
   author's plugin ID.
3. [Activate the plugin](runtime.ts). QuickJS runs the module in a separate
   WebAssembly instance. The plugin can register commands during activation.
   It cannot display a notification then, even with approval.
4. [Register the command](registry/contributions.ts). ZDS checks the title, local ID
   and handler before adding the command to the palette. The function stays
   in QuickJS. ZDS receives a [callback](runtime.ts) bound to that instance.
   ZDS rejects a hand-written callback reference, even if the author
   guesses the index of an existing function.
5. [Run the command](runtime.ts). When the user chooses **Hello plugin: Say
   hello**, the handler calls `zds.ui.notify`. Before displaying text, ZDS
   checks that the instance is still active and that both the declaration
   and the installation grant include `ui.notify`.

## User settings

Search Settings for **Greeting** to change what the Hello command displays.
Text and number fields save when you leave the field. Switches save immediately.
A plugin declares fields and defaults. ZDS renders the controls and stores
overrides under the installation ID. A plugin can read only its own declared
keys. A checkbox in a plugin's settings cannot grant it permission to do
anything.

Disabling a plugin hides its page and keeps its overrides. If an update changes
a field's type, ZDS uses the default until the value fits the schema again or
the user resets it.

## What survives a restart?

A snapshot keeps the approved source in the account's Resources directory.
[Storage](persistence.ts) saves its SHA-256 digest in `personal-plugins.toml`
and checks the copy before compiling it again. Editing the original file leaves
the snapshot unchanged. The digest detects a changed copy while the reference
is intact. It cannot identify the author or protect against someone who can
rewrite both files.

If a snapshot requests a permission that this version of ZDS cannot grant,
Settings lists the unsupported request. If the user revoked a supported
permission, Settings offers a new approval for that specific snapshot.

Reinstalling a plugin with the same declared ID keeps the first installation's
ID and enabled state and replaces its grants with the new approval. ZDS removes any
duplicate installations without combining their grants.

| Action in Settings | Effect after a successful save |
| --- | --- |
| Disable | Stops the plugin and keeps its grants for later use. |
| Revoke permissions | Removes the grants. Code that needs them requires approval again. |
| Uninstall | Removes the installation, settings and grants. |

All three actions stop the current instance immediately. A caller holding an
old command can no longer run it, even while ZDS removes the palette entry.
If saving fails, retry before restarting. Reloading or restarting can restore
the previous saved decision.

An invalid preferences document blocks restoration for that account. ZDS leaves
the document in place. A missing or damaged snapshot affects just that
installation. It stays visible in Settings so the user can retry or remove it.

Other windows use change notifications to reload the account's saved decisions.
If an external editor changes a saved file, reload the tab or restart the
desktop app to read it again. If another window saved first, choose **Retry**
to refresh the list before making the change again.

## Limits of the sandbox

ZDS gives QuickJS no browser, Node, Electron, filesystem or network APIs.
The [SDK](../../../packages/zds-plugin/API-V1.md) supplies types for authors.
Compilation removes type imports. Authors must bundle private libraries into
the source file because QuickJS has no host module loader.

QuickJS runs on the renderer thread. Each instance has an 8 MiB guest heap
limit and a 256 KiB stack limit. ZDS sets a 100 ms interrupt deadline for
startup and for each command. The deadline covers guest execution. ZDS also
spends time compiling source and processing messages. Several plugins can
still slow down the application.

## Writing a plugin

Use a single `.zds.js` or `.zds.ts` file. Default-export an object with literal
`metadata` and a synchronous `activate` function. In TypeScript, use
`import type { Plugin } from '@zoo/zds-plugin'` and check the object with
`satisfies Plugin`. The [example](examples/hello.zds.ts) shows both.

## Adding a capability

Keep registration separate from access. A future command that edits a project
would need a grant scoped to that project. Switching projects must never
redirect an existing approval to a different project.

A trusted feature provides an [adapter](registry/contributions.ts) that parses
the plugin's data and builds a Plankton extension. Check access again where
ZDS performs the operation. Keep application services and UI objects in ZDS.
See [contribution authority](../../dev-docs/adr/0002-personal-contributions-and-authority.md)
and [API versions](../../dev-docs/adr/0003-personal-plugin-versions.md) for
the design decisions.

## Develop a plugin

Choose **New personal plugin** or **New personal plugin from Hello example** in a writable project. The Plugins Workspace places Project Files beside the Text Editor and Plugin Builder. Expand Zookeeper below them for help with the selected file. Opening a source file compiles it without running it.

Undo in the Text Editor also reverses profile and permission edits made in Plugin Builder. Review access, start a preview and choose **Run** beside a contributed command. Two Builder placements share a preview for the same document.

- Preview ends when you close the source.
- Install a snapshot to keep the exact reviewed build across restarts.
- Install for development to follow the linked editor while it is open. Closing it stops the installation until you reopen that source.

**User > Plugin Authoring** controls automatic Workspace selection, preview reloads and whether a failed build leaves the previous preview running.

Development follows the open buffer, including unsaved changes. After a restart, reopen the linked file to resume. The installation stores only the link and its approvals. Save source edits in the project to keep them.

## Document executors and editor views

Open `src/lib/personalPlugins/examples/line-count.zds.ts` in Plugin Builder.
Approve its permissions and start a preview. Open a Markdown file in the
same project and choose **Line count**. The view counts the lines in the live
buffer and offers an action to append a blank line.

- `document.read` authorizes a snapshot of the open document, including unsaved
  text, when the user chooses **Run on this document**. An editor view can call
  an executor contributed by the same installation.
- `document.runAutomatically` lets a view declare `runAutomatically: true`. ZDS
  runs it when the view becomes active on a matching file and refreshes it as
  the buffer changes.
- `document.write` enables explicit edit actions. The plugin proposes ordered
  UTF-16 changes for the authorized revision. ZDS applies the patch through the
  editor's undo history and respects read-only buffers.

## Trying two capabilities from one plugin

1. Install a plugin with ID `fasteners` and add
   `provides: ["fasteners/catalog", "fasteners/prices"]` to its metadata
   before installation. Its release label can be `"2.4.0"`.
2. Install two plugins with different IDs. Give one
   `requires: ["fasteners/catalog"]` and the other
   `requires: ["fasteners/prices"]`. Both can run with one provider.
3. Try replacing Fasteners with a release that drops the catalog. The
   review identifies the affected plugin. Disable that consumer before
   proceeding or keep the installed version.
4. Disable Fasteners. Dependent commands disappear. Restore the provider and
   enabled consumers resume after ZDS rechecks their own grants.

Only installed plugins satisfy requirements. A preview cannot supply a contract.
Changing a development plugin's declarations requires reinstalling it. To
exchange data, both plugins also need typed methods and separate approvals.
See [Calling an installed service](../../../packages/zds-plugin/API-V1.md#calling-an-installed-service).
