# ZDS plugin API v1

API v1 defines how a plugin declares its identity and permissions, registers
contributions, and receives data from ZDS. The
[JavaScript and TypeScript declarations](index.d.ts) and the
[Rust SDK](rust/src/lib.rs) define the supported types for each language.

## Identity and activation

| Field | Requirement |
| --- | --- |
| `id` | A stable ID of 1 to 64 lowercase ASCII letters, digits, or hyphens, starting with a letter. ZDS uses it to recognize updates. |
| `name` | A display name of 1 to 120 characters. |
| `description` | Optional text of up to 2,000 characters. Use an empty string to omit it in Rust. |
| `apiVersion` | The integer `1`. Rust source declares `api_version: 1`. |
| `permissions` | The permissions the plugin requests. Use an empty list when it needs none. |

A `.zds.js` or `.zds.ts` file exports a default object with literal `metadata`
and a synchronous `activate(zds)` function. A `.zds.rs` file declares
`PluginMetadata` and uses `export_plugin!` to publish it alongside its
activation function. ZDS reads metadata before running any plugin code.
Unsupported API versions are rejected before activation.

During activation, the plugin registers contributions. Hosts can start a new
instance when a plugin is enabled, restarted, or updated. Keep durable state in
declared settings where the language supports them. Each instance runs in a
sandbox with resource limits. Plugins can use the document snapshots and other
values that ZDS explicitly supplies.

## Contributions and permissions

JavaScript and TypeScript can register commands, settings, executors, and
editor views. With the typed Rust SDK, register an executor and an editor view
that renders pages. Rust artifacts can also use the notification command
protocol described below.

Settings belong to the installation. ZDS renders their controls and supplies
values of the declared types. Commands run when invoked through ZDS. A document
view may choose an executor contributed by the same plugin and receive its
result for the same document snapshot. Page indices are zero-based.

A declaration requests access. ZDS enforces the installation's approved grants
each time a contribution or operation needs them.

| Permission | Access |
| --- | --- |
| `ui.notify` | Display a notification through a plugin command. |
| `document.read` | Read text, including unsaved changes, from the open document authorized for the current view or run. |
| `document.runAutomatically` | Process snapshots while a matching plugin view is active. The plugin also needs `document.read`. |
| `document.write` | Propose a patch for the authorized document through an explicit edit action, or allow direct edits in a view that supports them. The plugin also needs `document.read`. |

A document snapshot includes its text and an opaque revision. A patch must
name that revision and use ordered, nonoverlapping UTF-16 offsets. ZDS checks
that the snapshot is current and the document is writable. Accepted edits go
through the editor's undo history. The same offset rules apply to rendered
Markdown ranges. These grants apply to the current document interaction.

## Rust Wasm format

The v1 SDK emits one custom section named `zds.plugin.metadata`. Its payload
starts with the API version byte, followed by a permission bitmask byte and
three NUL-terminated UTF-8 strings. The strings are ID, name, and description,
in that order.
Bits 0 through 3 represent the table's permissions in order. The original
line-count artifact uses `zds.plugin` with the same payload starting at the
permission byte. ZDS reads that earlier section as v1.

The module imports only `env.memory`. The module exports the following functions.

| Export | Contract |
| --- | --- |
| `zds_activate() -> i64` | Return the JSON contribution array. Each entry has a `kind` and a `definition`. Callback references in definitions use `{ "callback": number }`. |
| `zds_input() -> i32` | Return the writable input address for a document callback. Required for document callbacks. |
| `zds_invoke(callback: i32, length: i32) -> i64` | Invoke the registered callback. Its input is `length` bytes of UTF-8 JSON at the input address. A command receives length zero and can return one `{ "notification": string }` or null. |

For result values, the upper 32 bits hold the address and the lower 32 bits
hold the UTF-8 JSON byte count. A zero result represents null. ZDS copies the
result before invoking another callback. Calls run serially for each instance.
The Wasm build limit is 1 MiB, and each input or result is limited to 256 KiB.

## Changes after release

A supported API version keeps its published behavior across ZDS releases.
Additions within v1 must preserve existing behavior for plugins that omit them.
Changing the meaning of a field, callback, or permission requires a new API
version. ZDS can run multiple versions together by selecting their host adapters.
Security checks apply to every supported version, and expanding access requires
new approval.

ZDS stores installed Rust artifacts and can restore them without rebuilding
the source. Source rebuilds and artifact execution are separate compatibility
checks. Hosted builds use a pinned SDK and Rust toolchain. Keep the compiler
toolchain available for every API version whose source ZDS still supports.
The [compatibility fixtures](../../src/lib/communityPlugins/fixtures/README.md)
retain previously compiled artifacts to check that newer hosts can still run
them.
