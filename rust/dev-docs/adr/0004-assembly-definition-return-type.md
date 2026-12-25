# Give assembly definitions a distinct KCL type

The object returned by [`sketch()`](../../kcl-lib/std/sketch.kcl) has members
that depend on the bindings in the sketch block. KCL cannot express that object
type, so the signature uses `any`. This leaves readers of the standard library
signatures and generated documentation guessing what a sketch block returns
and which functions accept its result.

`assembly()` returns an opaque `assembly::AssemblyDefinition`. Functions can
name that type in their signatures even when each definition has different
members. An ordinary object with the same members cannot stand in for a
definition.

KCL code can read block bindings through dot access. One function selects the
visible bindings so that the policy can evolve independently of the type.
The application receives only the type of the definition in program memory,
keeping its members and internal metadata private to the interpreter.
