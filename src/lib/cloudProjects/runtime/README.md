# Cloud project runtime

This runtime owns account-backed project state: remote project listings, open
project records, revision-checked save queues, reconciliation, thumbnail staging,
and in-flight refreshes. Its filesystem facade lets the application mount these
projects alongside directory storage without exposing that state to file callers.

The runtime uses `fs-zds/memory` for owned bytes and directory entries and implements
`IZooDesignStudioFS`. Generic filesystem implementations retain their own storage
resources; cloud project identity, persistence policy, and lifecycle live here.

## File naming failures

The cloud mount runs strict file creation and renaming in a batch with
`rollbackOnFailure`. An upload rejection restores the previous local snapshot,
so the editor can retry with its original source path. Revision conflicts reject
these mutations rather than reporting a reconciled snapshot as a successful
creation or rename. The editor adopts a new path after the upload is acknowledged.

Batches with `importFiles` prepare a private copy inside the project's
save queue. Other panes see new files only after the server accepts
the update. If it rejects the drop, the previous save state remains available
so Retry still applies to any earlier unsaved edits. A revision conflict
requires Retry to reload the cloud project before another write. Drop the
files again to retry the import.

## Upload content types

Project creation and updates send every file as `application/octet-stream`,
including KCL, TOML, images, and files with unknown extensions. The multipart
`body` metadata remains `application/json`. The API determines each stored file's
content type from its relative path using `mime_guess`, with an octet-stream
fallback. This avoids maintaining a second extension mapping in the client,
as agreed in [#15207](https://github.com/KittyCAD/modeling-app/issues/15207#issuecomment-7050005060).

## Archive limits

Cloud project ZIPs support up to 1 GiB (1,073,741,824 bytes) of compressed
archive data and up to 1 GiB of total expanded contents, with at most 10,000 ZIP
entries, including directories. These are inclusive limits.

This is the product budget [agreed in #15208](https://github.com/KittyCAD/modeling-app/issues/15208#issuecomment-7016007659),
using the binary units from that discussion. The API transport ceiling is not a
safe browser memory budget: the runtime retains the archive, decompression buffers,
and opened project contents in memory. Compressed and expanded sizes are checked
separately against the same budget; neither may bypass it. The entry cap also bounds
per-entry processing and metadata. Actual streamed bytes remain bounded even when
ZIP metadata understates the expanded size. Unsafe paths, duplicate paths, and
symbolic links remain rejected.

Projects over these limits can use a Directory library in the desktop app. Cloud
support beyond this budget would require a different loading strategy rather than
removing the decompression bounds.

Project creation and updates apply the same 1 GiB total file-content budget and
10,000-file cap before copying files into multipart Blobs or sending a request.
All project files count, including project.toml, previews, and empty files. Uploads
send raw files, so there is no compressed ZIP size to check on that path; multipart
metadata is not included in the project-content budget.

The hosted Zoo gateway also limits each multipart request to 100 MiB. A drop into
an open hosted project checks incoming sizes against the current snapshot after
earlier saves finish, including unsaved edits and any pending preview. This happens
before reading dropped bytes. The estimate excludes multipart headers, metadata
and the empty-folder index, which can disappear during import. Splitting a drop
across saves does not reduce the final snapshot size. Custom deployments can
have different gateways.

Boundary tests use small configurable ZIP byte budgets, shared upload buffers,
and empty files for the entry limit, so they do not need gigabyte-sized fixtures.
