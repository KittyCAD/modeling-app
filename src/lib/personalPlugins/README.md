# Personal plugins

Sign in and enable **Personal Plugins** under **Settings > Plugins**. Installations, grants and plugin preferences belong to that account and environment. Turning the feature off stops running code and preserves the approved snapshots. Opening a project never grants permission to run its code.

In **Settings > Plugins**, choose **Install from file…** and select a
`.zds.ts` or `.zds.js` file. Review its name and requested permissions,
then confirm the snapshot installation. In project Settings, you
can also select a saved file under **Plugin files in this project**, including
files in an open cloud project. ZDS saves and enables the reviewed
contents. Later edits to the file take effect when you install a new snapshot.

Run **Hello plugin: Say hello** from the command palette. Settings lets you disable a plugin, revoke its grants, or uninstall it.

## Source and SDK

Both `.zds.js` and `.zds.ts` default-export one object with literal
`metadata` and an `activate` method.

```js
export default {
  metadata: {
    id: 'my-plugin',
    name: 'My plugin',
    apiVersion: 1,
    permissions: [],
  },
  activate(zds) {},
}
```

ZDS reads the object before running the module. Write permission names as
literal strings in the array. Add an optional `description` of up to 2,000
characters to introduce the plugin during permission review.
TypeScript authors can check the object with `satisfies Plugin` from the SDK.

`@zoo/zds-plugin` is a types-only workspace package. Authors use `import type`
to get contribution shapes and the activation API; compilation removes those
imports. External editors can install `packages/zds-plugin` from a local checkout
until the SDK is published.

Sucrase strips TypeScript and emits a CommonJS module evaluated inside QuickJS.
There is no host `require`: runtime imports fail activation. No npm installation,
build scripts, native modules, or remote modules execute on the author's behalf.

## Contribution boundary

Public SDK types describe guest values. Internal contribution types containing
React components, DOM nodes, CodeMirror views, Signals, or application services
cannot cross this boundary. Shared pure data types can later move into SDK
modules and be imported by both the internal contract and its adapter.

A plugin supplies functions alongside its contribution data. Each function
belongs to the plugin instance that supplied it. A hand-written reference cannot
stand in for a function. Trusted core extensions register adapters in
`personalContributionAdaptersFacet`. Each adapter parses its own input, requires
any relevant declared and granted permissions, and returns native Plankton
extensions. Command IDs are namespaced by installation, independently of the
self-declared manifest ID. Adapters must not perform effects while preparing
contributions; acquisition failures must retain the previous installation.

The `command` adapter is implemented. The intended additional adapters are:

| Contribution point | Trusted host responsibility |
| --- | --- |
| Modeling tools | Bind a view/execution target and mediate reviewed modeling operations. |
| Layout areas | Register a namespaced `areaType` backed by a host-rendered surface. |
| Executors | Supply explicitly authorized snapshots, propagate cancellation, and discard stale results. |
| Editor views | Own the native view and render a guest-provided declarative UI description. |

Core features should contribute these adapters themselves. The personal plugin loader
should not grow a switch over every application feature. SDK contribution maps
can grow alongside their checked adapters. TypeScript declaration merging helps
authoring but grants no runtime authority. Async callbacks, callback arguments and
results, declarative UI, and protocol versions for additional contribution points
still need implementation before these adapters can be delivered.

## Permissions and isolation

The [contribution and authority decision](../../dev-docs/adr/0002-personal-contributions-and-authority.md)
records the boundary between registering features and receiving permission to
access data or perform privileged operations.

Each runtime generation has a separate QuickJS Wasm module, an 8 MiB guest heap
limit, a stack limit, and a 100 ms execution deadline per activation or command.
The host bounds contribution size/count and notification size/count. Guest code
has no browser, network, filesystem, Electron, or Node APIs. Module loading does
not expose the application's preload bridge. Compiler and runtime assets ship
with ZDS; they are not fetched from a plugin-specified URL.

The sole implemented privileged operation is `ui.notify`. Both declaration and
explicit installation grant are checked at the host call. Activation cannot show
notifications. Changed source can inherit the same grants during development;
new permissions pause reload for approval. Stop revokes access immediately,
including commands retained by an old caller. Installation grants persist by
installation identity. Disabling retains these
grants. Revocation stops the instance immediately and removes its persistent grant;
uninstall removes both the installation and its grants.

The string permission set is deliberately limited to this operation. Before
adding project or network access, introduce capability-specific parsed requests
and grants with host-resolved project/path/origin scopes. A bare `project.read`
boolean is insufficient. Keep contributions and authority separate: registering a
tool must not implicitly grant project edits or arbitrary command dispatch.
Permission denial, revocation, request timing, user defaults, and optional grants
belong to a host broker. Network access must use that broker, check redirect
destinations, exclude application credentials, and separately restrict local
network destinations. Project-read plus network grants permit disclosure to the
approved destination and must be explained together in approval UI.

These limits and tests are not a security audit. QuickJS currently executes on
the renderer thread; a worker-owned runtime and aggregate resource budgets need
evaluation before wider distribution.

## Installation and distribution

Installation records, startup activation preferences, and permission grants are
separate state. They are persisted as separate collections in a versioned,
account-scoped `personal-plugins.toml` in Resources. Projects can share source files but never supply grants.

A first installation gets a host-generated UUID, independently of its manifest
ID. Explicitly reinstalling that manifest ID replaces the installation in place,
enables it, and replaces grants with the permissions just
approved. Snapshot and development are mutually exclusive installation modes.
Reinstallation also consolidates copies created by earlier builds: the first
installation keeps its identity; other copies and their grants are removed
without merging. Existing copies are not changed merely
by opening the application. A snapshot copies the exact reviewed source into the same account directory as the installation record. The registry stores
the source's SHA-256 reference and the installation's grants. ZDS verifies the
copy against its reference before running it. A development installation stores
its selected source path. Restart compiles the
appropriate source and checks the API version, declared plugin ID, supported
permissions, and retained grants before activation. Development source declaring
a different plugin ID must be installed separately and receives no old grants.
Missing, invalid, or incompatible sources remain listed with their error for retry
or removal. One failed source does not block other installed plugins.

An inactive installation retains its grants; enabling does not approve additional
permissions. A changed permission declaration pauses reload for explicit approval.
Disabled installations remain disabled after restart.
Closing the application disposes runtimes without changing activation preferences.

The complete persisted document is parsed before use. Unsupported schemas,
malformed state, duplicate installation IDs, and orphaned or unsupported grants
fail closed and are never silently replaced with empty preferences. Writes detect
stale store snapshots; same-origin windows use Web Locks to serialize the
compare/write pair when available. Same-origin windows receive change notifications
and revoke their old instances before restoring the updated preferences. External
tools do not participate in that lock or notification channel; use Reload after
editing the file externally.
A failed disable, revocation, or uninstall write leaves the current instance stopped
and reports the persistence failure. Reload the list before retrying a stale write.

This slice does not implement hosted releases, cryptographic artifact digests,
signatures, publisher identity, or installation from Projects.

Future distributed installations must pin an immutable artifact/revision and
digest, separately from the Projects container ID and the author's version label.
Bundled or discovered source never inherits another user's grants and must not
run merely because a project opened. Published update approval and rollback must
operate on exact artifacts rather than following a mutable project revision.

## Verification

`npm run test:unit -- src/lib/personalPlugins` exercises the real QuickJS runtime,
permission denial, absent host globals, CPU/heap limits, reload failure, persisted
snapshot/development lifetimes, grant revocation, missing sources, stale writes,
and the Settings install/command flow across simulated app restarts. No KCL Wasm
build is required by these tests. Smoke testing the steps above still matters
for actual project-file opening and the packaged desktop application.
