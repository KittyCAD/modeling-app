# Save files per user

Use [`personalStorage`](registry/personal.ts) for files that belong to a signed-in
user on this device and should survive project changes and restarts. Each
namespace has a separate directory for each account and environment. If you
dismiss a popup in staging, you can still see it in production.

## Connect an extension

1. Declare `collection: personalStorage` in your Plankton Factory’s dependencies.
   In `create`, call `collection` with a stable namespace for your feature.
   The [announcements extension](../announcements/registry/index.ts) uses
   `collection('announcements')`.
2. Read the returned Signal in a `computed` or in an effect inside `start`.
   Its value is `undefined` until the user signs in and a file provider is
   available. Invalid namespaces, account IDs or environment names also
   yield `undefined`. Otherwise you get `accountId`, `environment` and `directory`.
3. Use the directory from that scope for the whole operation. If the account,
   environment or file provider changes, the Signal updates. A pending write
   keeps its original destination. Before showing the result of a read,
   check that the same scope is still active.

## Choose a file operation

Pass a single filename to [`parseResourceName`](directory.ts) and handle a
returned `Error` before using the name. The directory handles paths and creates
missing folders on the first write.

- `read(name)` returns the file’s text or `undefined` if the file is missing.
- `create(name, text)` returns `true` for a new file and `false` if it already exists.
- `write(name, text)` saves the text, replacing any previous contents.
- `list()` returns valid resource names. `remove(name)` deletes a file if present.

[Popup dismissals](../announcements/dismissals.ts) use `create` to save one
marker per announcement. Two windows can dismiss different popups without
overwriting each other’s choices. [Recent Chats](../zookeeper/recentChats.ts)
uses `write` to replace the saved view in `chat-view.txt` whenever the user
changes it.
