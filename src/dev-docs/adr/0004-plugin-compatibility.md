# Authors declare interfaces. ZDS checks compatibility.

Compare the interface an installed plugin needs with what an update offers.
A release label cannot establish compatibility. Keep the working installation
when ZDS detects a conflict, name the affected plugins, and explain what the
user can do. Put field paths, versions, and repair hints in developer details
for authors and Zookeeper.

## Direction matters

A replacement must accept every request the consumer can send and return only
values the consumer can handle. A callback reverses those roles. Use a single
data description for comparison, runtime checks, SDK types and diagnostics as
those features become available. Never execute a plugin to inspect its types.
An unsupported declaration must not silently become an unchecked match.

## Facets have a third contract

A Plankton facet combines ordered contributions into one result. Preserve the
inputs contributors can submit, the output readers can handle, **and the rule
that combines them**. For example, changing the winning editor from the first
match to the last can open the wrong editor with identical TypeScript types.

Record ordering, duplicate handling, the empty result, and what happens on
withdrawal. Test the empty case, competing entries in both orders, and removal
of the winner. Changing a saved area ID also needs a migration or a fallback.
Arbitrary combining functions cannot be compared by inspecting their types.
Keep incompatible policies separate until callers migrate.

Structural checks cannot prove behavior such as units, ordering or side effects.
Permission review remains independent. See [plugin versions](0003-personal-plugin-versions.md)
and [contributions and authority](0002-personal-contributions-and-authority.md).
