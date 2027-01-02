# Project libraries

A library is a named place to store projects. Both `directory` and `cloud` use
the same [registry contract](../../registry/contracts/projectLibraries.ts).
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

Both configured libraries and Project Operations use [the directory scanner](directoryScanner.ts).
Only the library root is enumerated. For each visible immediate subdirectory,
check for a root `project.toml` or `main.kcl`. Keep inaccessible folders visible
so Home can explain access problems. A configured entrypoint is a hint. Resolving
it, counting files and computing the latest edit across a tree require opening
the project. Leave those facts unknown during discovery.

Use **Open Folder** on desktop for a project without either marker. The command
navigates directly to the chosen folder without adding it to a library.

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
selected library on its detail page.

**Browser default.** Personal Cloud is the default library for new browser profiles. The settings entry and the
registry contribution share `cloud-personal`, so Home shows one library.
