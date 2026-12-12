# Vite registry prototype

Run `npm ci` and `npm run dev` in this directory. For the production build, run
`npm run build` and `npm run preview`, or serve `dist/` over HTTPS (localhost
works too) with these headers:

```text
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

Vite sets these headers for local development and preview. They allow Rolldown's
threaded WASM to use shared memory. The browser downloads the compiler only when
the extension is loaded.

## Guest access and Zoo sign-in

Run the prototype at `http://localhost:3000` to use the Zoo development API
for device sign-in. **Sign in with Zoo** displays a temporary code and opens
Zoo in a separate tab. After authorization, the account menu shows the
verified identity. The session stays in memory for the life of the page.
`VITE_ZOO_AUTH_API` can point a build to a Zoo API that allows its web origin.

The default signed-out view is a hidden Global workspace with a 50/50 split
between **Recents** and **Sign in**. Recents holds the last ten distinct opens.
Local files, folders, and Zoo cloud projects contribute to the list.
Recents stay in browser storage and are excluded from shared URLs.
Signing in opens Homebase, and signing out restores the guest layout.

## Homebase

Homebase is the built-in Global workspace. Its Cloud libraries area pages
through personal libraries and libraries in the active Zoo organization.
Select a library to browse its projects. Search matches names and descriptions
in batches of up to three API pages. **Continue search** picks up where an
empty batch ended. Requests stop when the area closes or the session ends.
Opening a project from Homebase opens its declared `default_file` from
`project.toml`, then falls back to root `main.kcl`, then the first KCL file
in the tree. A project with no entrypoint opens its folder view. The tree
loads from a versioned inventory. File previews download individual files
on demand. Each project click opens one tab for the selected entrypoint or
folder workspace. Select a tab to return
to its workspace, or close it with ×. Opening the same resource again selects
its existing tab. Cloud tabs close at sign-out.

## Opening the workspace

The entry point imports a small view descriptor. Startup and **Open Workspace**
call its loader, which fetches the workspace chunk and creates the registry for that
visit. The workspace factory declares the layout as a dependency, and the
layout declares the canvas. **Leave Workspace** disposes the workspace
registry, including any live plugins. Code already fetched can stay cached
when the workspace opens again.

The [URL contract](src/navigation/url-contract.ts) has two facets. At startup,
the first loader that recognizes the URL chooses a view. The workspace loader
recognizes `#workspace`. After a view change, publishers compose a URL for
copying or sharing, and the host replaces the current history entry once.
Later URL changes do not drive view selection.

## Global workspaces

The workspace dropdown switches between named Global workspaces and can
create, rename, or delete them. Each has its own layout tree in local
storage. A tree combines nested splits, tabs, and leaf areas. The starter
workspace includes a split and a tab group.

Drag a divider or focus it and use the arrow keys to resize. Double-click
the divider or press Enter to collapse the second side. Shift+Enter
collapses the first side. The collapsed rail restores the previous split
size. The icon and label in each area header open its scope menu. Right-click
a workspace tab to manage its binding. **Clear binding** steps back from
a file to its parent folder or project, and from a folder to Global scope.
Browse a bound folder or choose a local resource to rebind the same tab.
Area choices are grouped by the scopes available in that workspace. Editable
workspaces can also split or close areas. Cloud resource layout edits restore when the same account reopens the resource.
Local resource tabs keep their layout while open. Area types and their optional icon factories come from
the `workspace.areaTypes` facet.
The demo extension contributes an area while it is loaded.

## Folder and file workspaces

Use **Recents** in Homebase to reopen a cloud project or a file from the
same Zoo account and environment. Local selections can be reopened from
Recents while the browser session is open.

Use **Open local folder** or **Open local files** in the command palette, or
use the pickers in Recents. Browse a folder's children and open one to enter
its workspace. **Back** returns to the previous workspace. **Open as** on a
folder overrides automatic selection for the current visit.

Extensions contribute a matcher and starting layout to either
`workspace.folderWorkspaces` or `workspace.fileWorkspaces`. Higher-priority
matches run first. A folder matcher receives its title and can list and read
paths within that folder. File matchers accept a wildcard, a case-insensitive
extension, or a source predicate, as in ZDS editor capabilities. Text reads
for previews and matchers are capped at 256 KiB. The separate Zoo extension
recognizes KCL files and project folders.

The browser supplies a read-only selection backing. Each opened resource
carries its filesystem, so other openers can supply a different backing.
[`mountFsZds`](src/file-system/fs-zds.ts) adapts the fs-zds read methods from
a bounded backing such as NodeFS or ElectronFS to a selected root.

Area eligibility follows the workspace scope. Global areas are available
everywhere, Folder areas are available in Folder and File workspaces, and
File areas are available in File workspaces. The layout binds each area to
its declared scope. A file opened from a folder or project has its parent
tree on the left and its file view on the right. A standalone file opens
with its file view.

An area follows its workspace's binding by default. Use the area dropdown
to pin the current context or choose a different file or folder. A banner
marks a pin when it differs from the workspace's context. Clear the pin
to follow the workspace again. Rebinding a workspace keeps its layout.
An area that loses its context stays in place and asks for an assignment.
Saved layouts store pin references. Global pins resolve by workspace ID.
Cloud pins resolve by project and path after sign-in to the same Zoo account
and environment. Browser-local pins keep their label and ask for a file or
folder assignment after a reload. Extension bindings stay in the current
session unless they have a built-in reference.

Extensions contribute scope kinds through `workspace.scopeKinds`. A scope
kind defines how to resolve a binding for a workspace. Layout areas refer to
the kind by ID, so an extension can add an area scope without modifying the
layout renderer.

## File and conversation areas

**File tree** uses Web Awesome's expandable tree and opens a file on
selection. **Code editor** uses CodeMirror with a shared buffer and undo
history for each opened file. Editor language descriptors
classify files before capabilities and CodeMirror extensions match them.
Capabilities belong to the buffer. Native CodeMirror extensions belong
to the mounted view. The built-in KCL extension uses the same grammar
as ZDS. The KCL editor underlines syntax errors and provides **Format**
and the **Format code** command.

For a local file opened through the browser's native picker, use **Save**
or Cmd/Ctrl+S to write edits back to disk. **Download copy** saves a new
copy of the editor contents, including edits to cloud files and to files
opened through a browser's upload picker. In a folder opened with the
native picker, use **New file** or **New folder** in the file tree.

Homebase's **Zookeeper · All conversations** area pages through the
signed-in Zoo account's conversation history. **Zookeeper · Project
conversations** uses the IDs linked in the project's `project.toml`
for the current Zoo environment. Select a conversation to read its
transcript and load older messages. The Zookeeper areas browse history.

## Markdown preview

Markdown files open with a source editor and a preview. Edits show up
without saving. Relative links and images resolve within the opened folder.

## KCL modeling

File workspaces for `.kcl` files open with a code editor and a modeling
viewport. Files opened from a project also show its file tree. Sign in with
Zoo and choose **Run KCL** to execute the current editor buffer, including
unsaved changes. KCL is parsed in the browser and Zoo's geometry engine
generates the model. The browser renders the returned GLB locally. A
recent preview stays available when switching files. The viewport marks
it as out of date after an edit.

With the Zoo controls, right-drag to orbit and scroll to zoom. Choose
**Fit view** to frame the model. The geometry picker switches between
faces, edges, and bodies. Edge and body picking require CAD topology
in the export. To download a model from the current editor buffer, choose
GLB, STEP, or STL and select **Export model**.

Open **Settings** and look under **Modeling** to choose mouse controls,
camera projection, orbit mode, and touch controls. Changes apply to the
current viewport and are saved in the browser.

## Sharing a layout

The [state-slice facet](src/core/state-slice.ts) coordinates durable restore
and explicit sharing. The workspace contributes a versioned snapshot of its
status-bar visibility. Changing it during an ordinary visit saves it locally.
**Copy full share link** includes that snapshot in the copied URL, while the
address bar keeps the ordinary view URL.

When a recipient opens a full link, the shared layout takes precedence for
that visit. **Save as my layout** makes it the recipient's preference.
Leaving without saving restores their local preference. The app applies the
shared snapshot once at startup and removes it from the address bar after the
view opens.

## Design tokens and UI

[Tokens](src/ui/tokens.css) map Radix Colors to semantic CSS properties such
as `--surface`, `--primary`, and `--ring`. They also define shared spacing,
radii, and typography. [Shared styles](src/ui/styles.css) cover native
buttons, badges, and notices. The [button variants](src/ui/button.ts) use
Class Variance Authority and can be used from DOM code or JSX. Keep view
layout rules with the view and use the shared tokens for component styling.

## Commands, shortcuts, and settings

Open **Commands** with the toolbar button or `Mod+K`. Search, move with the
arrow keys, and run the selected command with Enter. The palette's generator
yields closed and search snapshots and hands selected commands to the host.
**Settings** opens from the toolbar, the palette, or `Mod+,`. `Mod+Alt+B`
runs the contributed status-bar command. Mod is Command on Mac and Ctrl
elsewhere. Shortcut conflicts leave the event unhandled.

Extensions contribute command definitions, keybindings that reference command
IDs, and toggle definitions with defaults. The settings panel renders only
contributed definitions. Settings values are signals with a local storage
snapshot. Unloading an extension removes its commands and settings from
the panels, and its saved settings are available if it is loaded again.

## Writing an extension

The [workspace contract](src/workspace/contract.ts) exports the facet tokens for
the layout, header, and status bar. Each token determines what an extension can
contribute and what the shell reads. Extensions export a typed `activate`
function that receives those tokens and returns a factory. A factory declares
its dependencies by name. TypeScript infers the values passed into `create`
from the exports of those dependencies.

The registry shares each factory instance among its dependents. It publishes
facet values together after construction succeeds and disposes of factories
that are no longer needed. `src/core/` contains the registry and browser
loader. Vite discovers static contributions in `src/workspace/contributions.ts`
and in each plugin's `contributions.ts`.

Use `contributeFrom(facet, () => value)` for a contribution that reads a signal.
The demo's mounted factory owns the button state. The shell observes the
header and status facets separately, so changing the button label leaves the
status bar and the registry graph alone. Leaving the workspace stops both
observations and disposes the factory.

Open the workspace, then click **Load extension** to run the browser path.
Rolldown reads the [demo entry](src/plugins/demo/extension/index.ts) and resolves its relative
import of `labels.ts`. Vite serves both as raw source in development and copies
them to `dist/live-extension/` for static hosting. The demo factory uses the
labels through a declared dependency and contributes to both facets.
**Unload extension** withdraws both contributions while keeping the canvas
mounted.

The [runtime](src/core/plugin-runtime.ts) takes a plugin ID and a same-origin
entry URL. Relative imports resolve within the entry's directory. Reloading or
unloading an ID affects only that plugin.

`npm run check` type-checks the host and both extension paths, including the
compile-time contract tests. Run `npm test` on Node 24 to check factory
disposal. Rolldown strips types when it bundles the live extension in the
browser. The example ships as trusted source and runs in the
app's origin. A personal plugin installer would need a sandbox and a loader
scoped to the files the user installed.
