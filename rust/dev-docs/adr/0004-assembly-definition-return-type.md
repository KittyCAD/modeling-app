# Give assembly definitions a distinct KCL type

The object returned by [`sketch()`](../../kcl-lib/std/sketch.kcl) has members
that depend on the bindings in the sketch block. KCL cannot express that object
type, so the signature uses `any`. This leaves readers of the standard library
signatures and generated documentation guessing what a sketch block returns
and which functions accept its result.

`assembly()` returns an opaque `AssemblyDefinition`. Functions can name that
type in their signatures even when each definition has different members. An
ordinary object with the same members cannot stand in for a definition.

In KCL 4, the prelude re-exports all public items from `std::assembly`.
Authors can use `assembly()`, `AssemblyDefinition`, `part()` and `Part`
directly. An explicit `import "std::assembly"` makes qualified names such as
`assembly::assembly()` and `assembly::AssemblyDefinition` available, even when
a local function shadows `assembly()`. The nested `std::assembly::lang`
module remains restricted to assembly blocks.

KCL code can read block bindings through dot access. One function selects the
visible bindings so that the policy can evolve independently of the type.
The application receives only the type of the definition in program memory,
keeping its members and internal metadata private to the interpreter.
