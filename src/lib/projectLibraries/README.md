# Project libraries

A library is a named place to store projects. Both `directory` and `cloud` use
the same [registry contract](registry/contract.ts).
`projectLibraryTypesFacet` maps each type to its provider's operations and Home
presentation.

## Who owns each type

- **`directory`** is built into the [project libraries extension](registry/index.ts).
  **Settings → Local Libraries** is available on desktop for managing folders.
  The extension reads those folders through `readRealizations` and provides local
  project operations through the file-operations service.
- **`cloud`** comes from the [cloud projects extension](../cloudProjects/registry/library.ts).
  It contributes Personal Cloud and the libraries discovered from the API, along
  with cloud project entries and operations. It supplies **Create cloud library**
  in its **Cloud Libraries** section on Home. Its refresh operation reloads the
  cloud library catalog and projects.

## Local discovery

The directory provider reads [known local projects](../knownProjects/knownProjects.ts)
and contributes to the same [catalog](registry/catalog.ts) as Cloud Projects.
Overlapping directory libraries share one entry per normalized folder path.
Discovery and mutations refresh each configured root containing a changed path.
Recent uses the directory modification time as a cheap approximation. Editing
an existing file in place may leave the directory timestamp unchanged.
Separate folders with a matching project ID stay distinct for copy warnings.
Home, menus, chat and [project commands](commands/index.ts) query
`projectCatalogEntriesFacet`. Existing project arguments carry catalog IDs,
including the legacy `projectName` file argument. Commands resolve the ID again
before acting. A missing choice never becomes a folder name. **Open Folder**
accepts an explicit unlisted path. Creation goes through a writable library provider.

[File destinations](commands/fileDestinations.ts) include writable local projects
under the active directory and the writable open project. Writes use the exact
catalog path, and duplicate titles include the path in the picker and review.
An open local folder outside configured roots contributes a temporary entry
without library membership while its workspace is selected.
Entering Home, searching and opening a picker never list
the library folder. The [directory scanner](directoryScanner.ts) checks known
paths for availability, title and entrypoint hints. Missing paths stay in the
index so reconnecting a drive restores its projects.

**Find Projects** explicitly lists one library's immediate children and remembers
readable, non-hidden folders containing `project.toml` or `main.kcl`. On desktop,
**Open Folder** also works for nested projects and folders without either marker.

[Personal storage](../resources/registry/personal.ts) keeps one local index per
account and environment under `known-projects`. Signed-out sessions use memory
only. Operations capture their index before awaiting filesystem work, and Home
discards cached rows on account changes. Copies and imports recheck ownership
after reading the source and before handing files to a destination provider.

The index stores one address per normalized path. Successful creates,
imports, duplicates and clones add addresses. Deleting a project removes its
address. Only selecting an opened local workspace records a visit, so a future
Recent projects view can use the same records independently of library settings.

## Acting on a catalog entry

Cards, commands, menus and chat use the same `projectLibrariesService`.
Its [project operations](projectOperations.ts) resolve the first available
provider in configured library order. The service tracks pending work by
entry ID. Changing a provider affects subsequent actions while an existing
operation retains its progress until it finishes.

- The directory provider delegates creation, title writes and deletion to
  [Project Operations](../projectSession/projectOperations.ts), which owns
  storage and the known-project index. The provider invalidates its listing.
- Cloud Projects owns remote writes and thumbnail subscriptions. Views subscribe
  through the entry while a thumbnail is visible.
- Copying uses the source and destination providers even within a single
  library. Project Libraries flushes the active editor before collecting files.
  Separating folders with a shared local project ID is a directory operation.

## How Home assembles the list

[`projectLibrariesFromSettings`](index.ts) combines configured libraries with
provider-contributed libraries by ID. A configured entry takes precedence for a
matching ID. Pickers use library IDs for selection, with titles and optional
command labels for display.

The [Home overview](../../routes/Home.tsx) renders **Local Libraries** first in
settings order, followed by the sections contributed through `homeSection`. A new
provider can contribute its own discovered libraries, section title, and project
operations through the registry. Provider-specific discovery and
management belong in that provider's extension.

**Refresh** next to Search reloads the visible libraries on the overview or the
selected library on its detail page. For local projects it checks known paths.
After renaming a folder outside Studio, use **Find Projects** to discover its
new address or **Open Folder** to select it directly.

**Browser default.** Personal Cloud is the default library for new browser profiles. The settings entry and the
registry contribution share `cloud-personal`, so Home shows one library.
