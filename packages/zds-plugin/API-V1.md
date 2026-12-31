# Personal plugin API v1

Once ZDS releases this API, a JavaScript or TypeScript plugin written against
v1 keeps working in later ZDS releases without changes to its source. The
[SDK declarations](index.d.ts) describe the v1 authoring interface.

## Source and activation

A `.zds.js` or `.zds.ts` file default-exports an object with literal
`metadata` and a synchronous `activate(zds)` function. The metadata declares
`id`, `name`, `apiVersion: 1`, and an array of permission names. It may include
a `description`. ZDS reads these fields before evaluating the module so the
user can review the permission requests.

Plugins register contributions during activation. For example, a command
has a local ID, a display title, and a synchronous handler. ZDS calls the
handler when the user runs the command. A command can call
`zds.ui.notify(message)` when the plugin declares `ui.notify` and the user
has granted it. ZDS enforces those conditions at runtime.

## Design data

Version 1 provides no model or network API. Future access to geometry must
keep [design data local](../../src/dev-docs/adr/0002-personal-contributions-and-authority.md#keeping-design-data-local).
Permission to read a model never authorizes sending it elsewhere.

## Adding another API version

Additions to v1 must preserve the behavior of existing v1 plugins. Changes
to the meaning of a published field, callback, or permission require a new
API version. When ZDS adds v2, it will select the host interface using the
version declared in the plugin. Existing v1 installations will still use
the v1 interface. Authors can adopt v2 by updating their source and
installing the update. Any expanded access requires fresh approval.

ZDS applies current sandbox and security checks to every supported version.
Compatibility covers the documented behavior and authority of each API.

## Compatibility check

The unit test suite runs the
[frozen v1 plugin](../../src/lib/personalPlugins/fixtures/v1/hello.zds.ts)
through the current source compiler and QuickJS runtime. It checks that the
host reads its metadata, registers the command, delivers the notification
when approved, and denies it without approval.

Keep the fixture source and expected behavior fixed when adding v2. Add new
fixtures for new API versions and behaviors.

## Versions and dependencies

Use an optional `version` such as `"2.4.0"` for the plugin release. Use three
decimal components without leading zeros. Keep `apiVersion: 1` for the v1 SDK.
ZDS displays the release label without ordering releases or inferring compatibility.
Authors can omit it. Changing the label alone has no effect on resolution.
Bundle private code in the plugin file. Type imports disappear during compilation.
ZDS has no package installer or runtime module loader.

For contributors, add the public shape to `Contributions`, select the contract
major in `ContributionVersions`, and pin the corresponding host adapter in
`v1Contracts`. An incompatible change needs a new contract and a compatibility
test proving old sources still select the original adapter.

## Installed capabilities

A plugin with ID `fasteners` can declare
`provides: ["fasteners/catalog", "fasteners/prices"]`. Another plugin
can declare `requires: ["fasteners/catalog"]`. Use `provider/name` without
a version suffix. Both names start with a
lowercase letter and use lowercase letters, digits and hyphens. Declare at
most 32 distinct entries per list.

ZDS checks the name and the running provider independently of release labels.
A name cannot establish that two implementations behave the same.
These declarations control activation only. A provider must be installed and
running. A match grants no permissions and exposes no callable methods.
ZDS never downloads missing code. A plugin ID is a local name, not proof of
publisher identity.

## Checking interface changes

For TypeScript plugins, declare the methods you provide or use in a top-level
exported interface. Each quoted key must also appear in metadata under
`provides` or `requires`.

```ts
export interface PluginContracts {
  'fasteners/catalog': {
    find: (query: { diameter: number }) => { length: number }[]
  }
}
```

ZDS checks the consumer's declared methods against the provider before
activation and replacement. A provider can add an optional input or return
extra fields. Requiring a new input or removing a promised output blocks the
update for affected consumers. The host saves a normalized declaration so
the comparison survives restarts. Reinstall after changing a development
plugin's interface.

Use one inline object parameter and inline data types. Supported values are
strings, numbers, booleans, records with required or optional properties,
and arrays. Use simple ASCII identifiers for fields and methods. References
to other types, unions, overloads and generics are unsupported. Untyped
requirements continue to check availability alone. Matching data shapes
cannot establish units or the order in which a facet combines contributions.

## Calling an installed service

Install the [catalog](../../src/lib/personalPlugins/examples/fasteners.zds.ts)
and [bolt finder](../../src/lib/personalPlugins/examples/bolt.zds.ts), then run
**Find an M4 bolt**. Previews cannot exchange messages.

1. Both files declare the TypeScript interface above. The catalog provides
   `fasteners/catalog` and the finder requires it.
2. The catalog requests only `plugin.serve`. During activation it calls
   `zds.services<PluginContracts>().provide(id, methods)` for every service.
   It cannot register other contributions, read documents or call plugins.
3. The finder requests `plugin.call` and optionally `ui.notify`. From a command,
   call `zds.services<PluginContracts>().call(id, 'find', { diameter: 4 })`.
   ZDS checks the current grants and running provider on every call.

Calls are synchronous and limited to four per command. Requests allow 16,000
JSON characters and replies use the existing 262,144 character limit. ZDS
bounds traversal, checks both declarations, and copies only declared fields.
A failed call throws inside the caller without forwarding provider exceptions.

Treat everything sent as shared. A provider can keep data in memory and return
it to another approved caller. Approval covers the named local services,
including future replacements. Only install providers you trust with the data.
