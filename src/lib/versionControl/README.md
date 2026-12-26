# Version history

In a branch preview or local development build, choose **History** in the Studio header. You can also use **Version history** in the command bar. The Plankton plugin is enabled under **Settings → Plugins → Version history**. Turning it off leaves Studio's basic saved-version reader available.

## Review a cloud project

- From Home, use **Cloud project** to switch projects. From a project, **History** follows the open cloud project. Local-only projects have no cloud revisions.
- The timeline connects recorded parent versions. **Current** marks the latest working head. **Viewing** marks an older version open in Studio. An unknown parent is left unconnected. **Other versions only** shows saves outside the loaded current line. **Load older versions** extends the search range.
- Select a save to inspect its metadata, saved preview and files. **Open read-only** opens that snapshot in a separate tab. **Download ZIP** exports its archive.
- **Compare** starts with the recorded parent when available. Use **+** beside any other row to pin it as A, then select B. Swap A and B to reverse the comparison. A wipe overlays two saved thumbnails. Camera and framing can differ between saves. Use the model tab for a 3D inspection.
- File comparison uses paths and content digests. Equal-length files without matching digest information are unverified. Changed lines are grouped with context. Small paired edits highlight the changed text within each line. Inline inspection supports recognized UTF-8 text formats up to 256 KiB per file, 4,000 lines, and a bounded diff. Use the ZIP for larger or binary files.

## Save a version or start a workspace

**Create checkpoint** names a child of the selected, already-saved version. It leaves the current version in place. If the response is interrupted, retry with the same name and note. Studio reuses the checkpoint request key for up to 24 hours in the same browser when storage is available. It retains a hashed lookup key, timestamp and request ID in the retry record.

**Create workspace** makes a separate editable project in the same library from the selected version. This uses Studio's project copy operation and gives the copy a new identity. The original project and its version graph remain available. If the result is unclear, check Home before retrying.

Both commands require edit access, a valid project archive, a root project.toml and the entrypoint. The copy also needs a known library destination or a personal project. Studio rechecks access and the destination after downloading the snapshot. Pending edits stay in their original workspace. Merging workspaces, advancing the current head and automatic alignment of 3D geometry are outside this preview.

## Extension points

The version control area accepts a view through `historyViewFacet`. Providers supply `versionHistorySourcesFacet`, and can offer a Home catalog and revision tools. The Zoo Cloud provider owns its API calls, pagination, archive validation and account lifetime. Other providers retain the existing reader when advanced tools are absent.
