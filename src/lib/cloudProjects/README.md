# Cloud projects

This subsystem owns account-backed projects: remote identity, revision-checked
persistence, thumbnails, live updates, reconnection, and cloud library workflows.
`runtime/` owns the project snapshots, account and revision state, save queues,
cloud API access, and recovery lifecycle. It uses `fs-zds/memory` for file bytes.

## Boundaries

- `service.ts` creates the cloud project runtime, coordinated file adapter, and
  thumbnail cache. It exposes a filesystem mount rather than constructing the
  application's local filesystem runtime.
- `registry/extension.ts` wires authentication and contributes the mount and cloud
  service. `registry/library.ts` contributes the cloud libraries and their project
  operations, along with project storage addresses and thumbnail watchers for Home
  entries. It provides the **Cloud Libraries** section and a refresh operation
  that reloads the cloud catalog and projects. See
  [Project libraries](../projectLibraries/README.md) for how Home combines cloud
  and directory libraries.
- `storage.ts` binds a cloud path to a `ProjectStorage` handle. Editors consume
  write availability, save state, watch events, and refresh through that handle;
  they do not derive storage policy from a cloud ID or path prefix.
- `registry/session.ts` owns connectivity listeners and reconciliation delivery.
  The project session owns applying an authoritative snapshot to editor buffers,
  the project tree, and Rust, including guards against superseded work. It also
  owns save retry and editor readback; the save badge only displays status and
  invokes the session action.
- `watchProjectUpdates.ts` checks for changes when the app regains focus or
  the event stream reports a change to the open project.
  Each project shell owns its subscription and cancels outstanding checks
  when the user leaves the project.
- `registry/extension.ts` forwards project events from the app-wide
  `userEventsService` to cloud storage. The service shares one authenticated
  SDK stream across features and replaces it when the token or API URL changes.
- `cloneOpenedProjectToCloudLibrary.ts` owns the explicit workflow of cloning an
  existing project into Cloud for publication. Publication itself lives in
  `lib/publishing`.

The generic file-operations service routes paths to contributed mounts and asks
those mounts to batch edits when required. Each provider owns its runtime's
lifetime. Project sessions release their watch subscriptions; the cloud registry
items release their listeners and runtime on disposal.
The project-session storage watcher owns backing-change refreshes independently
of React, and ignores callbacks from replaced or disposed project openings.

Cloud identity remains explicit where it is part of a user workflow or external
protocol, such as library entries, routes, publishing, and Zookeeper prompts.
Those boundaries can request operations on cloud projects without spreading
cloud persistence policy into the editor or filesystem coordinator.

**Move project** lists other cloud libraries visible on Home. The API checks
permissions and uses the project's metadata revision to change the library.
Moving a personal project to a library in the active organization transfers
ownership first, then assigns the library using the revision from the transfer.
If assignment fails, the project appears in **Unassigned projects** so its
library can be selected again. Moving a project you created out of the active
organization returns it to **Personal Cloud**. For a named personal library,
the app then reads the new metadata revision and assigns that library. If
assignment fails, retry from **Personal Cloud**. A move preserves the project ID
and history.

Share opens the same **Move project** picker for the current cloud project.

## Live project updates

The app checks for missed saves when you open a project, return to it, or
switch back to its Tab or window. It also checks when the event stream
reports a change to the visible project. Several notifications during a
check cause one more check when it finishes.

There is no periodic check. Reconnecting the stream, typing, or finishing
a Zookeeper prompt alone does not trigger a check. The stream has no replay,
so a missed save may stay out of view until you return to the project or
another change arrives.

When the Zookeeper worker supports cloud saves and the project is saved,
the app sends the project ID and its saved revision with the prompt. The
event stream reports the worker's saves just like any other cloud change.
The app reads the current manifest and downloads changed files from that
revision. An explicit historical download still uses the requested revision.

Tool results in chat never trigger a cloud refresh or write. Only local
projects apply patches from successful live `edit_kcl_code` results.

A cloud project can change while its editor is detached. The mount may
already match the server when the editor returns. The project shell checks
clean documents against saved text when they attach and when it checks
for remote changes. It skips dirty documents and pending or failed saves.

## Autosave and concurrent writes

The new project shell forces autosave for cloud projects, using the same 1.5-second
inactivity timeout as KclManager. Local projects also autosave by default; users
with the project shell feature flag can disable Autosave in settings for manual
saving. Named documents share one autosave timer across their views and modes.

Cloud writes include the acknowledged revision. If the server rejects a write
with HTTP 409, the runtime downloads and adopts the remote project, replacing
local working files and open buffers. This follows the existing editor's policy:
concurrent edits are not merged or preserved in a recovery dialog. The Save
baseline follows the adopted snapshot, rather than the discarded submission.
Remote updates leave dirty or saving buffers alone.

While offline, cloud documents are read-only in every mode. Both CodeMirror and
the backing document enforce that policy, including undo and redo. Pending edits
remain in memory, and autosave resumes after reconnecting. Failed cloud writes
are retried on reconnect; other failures remain visible in the project status.
A future CRDT extension can provide offline editing and reconciliation instead.

## New project shell

Cloud project links use `/project/:id`, where the ID is the API project ID.
Signed-out browser users return to that project link after signing in.
Sharing a project link does not change who can access it.

The `versionControl` extension contributes **Version history** to the Area picker.
Zoo Cloud and desktop Git contribute history sources through
`versionHistorySourcesFacet`. Each source binds to the original project address
so a version link can open before a session exists. Exactly one source must
match the address. Aquarium links open the published snapshot without exposing
the project's version list. Each provider owns its own read-only mount and
shares the same editor policy.

Opening a save adds `?version=<id>` to the project URL and opens a separate tab.
**Project Files** shows the entire saved tree and the same short version ID as
the tab. Switching files, opening another tab from the tree, and reloading keep
that version. The session releases its isolated, read-only mount when it closes.
Signing out or switching accounts also closes saved versions, even in background tabs.

Opening a Personal Cloud card takes you to `/project/:id`. The loader waits for auth, opens the cloud storage mount,
reads the project, and opens its initial editor
through the same helper as `/local/:path`. Failed or cancelled discovery leaves
the previous session selected. No local copy or default file is created.

`next/session.ts` watches the active cloud project and its selected Tab. Accepted
snapshots update the file tree, editor contents, and Save baselines together.
Editor adoption replaces only the changed text range, preserving cursor mapping
through unchanged text; identical contents do not dispatch a document change.
Returning Home stops checks for that project. A retained Tab can keep its
editors open until you return.

### Smoke test

1. Open a disposable cloud project from Home. Edit Code and wait
   about 1.5 seconds. The unsaved dot should clear without Cmd/Ctrl+S; reloading
   should restore the saved text.
2. Disconnect the network. Code should become read-only and a compact status
   should explain why. Reconnect; pending edits should save and editing resume.
3. To exercise a concurrent write, edit the same project in two windows nearly
   simultaneously. A write against an outdated revision adopts the cloud version
   without a dialog. Use disposable work: the competing local edit is discarded.

`next/session.test.tsx` exercises cloud autosave, revision-conflict adoption,
fresh-session reopening, offline status and read-only tabs, blocked Code edits,
and saving pending changes after reconnecting. It uses the real registry,
editors, saving, mounted file operations, and cloud runtime with fake timers and
mocked cloud API calls; no browser, engine, or Wasm binary is needed.

Project-card routing and cloud loading are already covered by
`src/components/AppProjectCard/AppProjectCard.spec.tsx` and
`src/lib/projectSession/registry/loadProject.test.ts`. Generic autosave and read-only policy behavior
belongs in `src/lib/save/autosave/autosave.test.ts`; snapshot tree and metadata
variations are covered by `next/snapshot.test.ts` properties.
