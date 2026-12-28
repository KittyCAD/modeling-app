---
title: "Projects and modules"
excerpt: "Documentation of the KCL language for the Zoo Design Studio."
layout: manual
---

`KCL` allows splitting code up into multiple files.  Each file is somewhat
isolated from other files as a separate module.

In KCL 3.0, the entry point selects the language version for the whole project.
For imported KCL files:

- An explicit `kclVersion` must match the entry point's version.
- A file without `kclVersion` inherits the entry point's version.

See [Migrating to KCL 3.0](/docs/kcl-lang/migrating-to-kcl-3) for updating an
existing project.

When you define a function, you can use `export` before it to make it available
to other modules.

```kcl
// util.kcl
@settings(kclVersion = 3.0)
export fn increment(@x) {
  return x + 1
}
```

Other files in the project can now import functions that have been exported.
Variables follow the same rule. Declare `export width = 20mm` in `util.kcl` and use `import width from "util.kcl"` in the other file.
Use `import * from "util.kcl"` to bring all of the module's exported names into the current file.

```kcl,norun
// main.kcl
@settings(kclVersion = 3.0)
import increment from "util.kcl"

answer = increment(41)
```

Import statements must be at the top-level of a file. It is not allowed to have
an `import` statement inside a function or in the body of an if‑else.

Multiple functions can be exported in a file.

```kcl
// util.kcl
@settings(kclVersion = 3.0)
export fn increment(@x) {
  return x + 1
}

export fn decrement(@x) {
  return x - 1
}
```

When importing, you can import multiple functions at once.

```kcl,norun
@settings(kclVersion = 3.0)

import increment, decrement from "util.kcl"
```

Imported symbols can be renamed for convenience or to avoid name collisions.

```kcl,norun
@settings(kclVersion = 3.0)

import increment as inc, decrement as dec from "util.kcl"
```

## Avoid circular imports

Imports between local KCL files must form an acyclic dependency graph: following
the imports from one file must never lead back to that file. KCL cannot execute
a project with a circular import.

For example, this project has a circular import because `main.kcl` imports
`wheel.kcl`, which imports `main.kcl`:

```kcl,norun
// main.kcl
@settings(kclVersion = 3.0)
import makeWheel from "wheel.kcl"

export wheelDiameter = 20mm
wheel = makeWheel()

// wheel.kcl
@settings(kclVersion = 3.0)
import wheelDiameter from "main.kcl"

export fn makeWheel() {
  return wheelDiameter
}
```

Executing this project reports a `circular import of modules is not allowed`
error. Re-exports can create the same problem if they lead back to an earlier
module.

To break a cycle, move shared values and functions into a dependency-only file
that does not import its consumers. Both of the original files can then import
the shared dependency:

```kcl,norun
// parameters.kcl
@settings(kclVersion = 3.0)
export wheelDiameter = 20mm

// wheel.kcl
@settings(kclVersion = 3.0)
import wheelDiameter from "parameters.kcl"

export fn makeWheel() {
  return wheelDiameter
}

// main.kcl
@settings(kclVersion = 3.0)
import wheelDiameter from "parameters.kcl"
import makeWheel from "wheel.kcl"

wheel = makeWheel()
```

For all projects, keep dependencies flowing in one direction:

1. Parameter modules import nothing.
2. Utility modules may import parameters.
3. Part modules may import parameters and utilities.
4. Assembly files and `main.kcl` may import parts.

Part, utility, and parameter modules should not import `main.kcl`. If two files
need the same definition, extract it into a lower-level shared module instead of
making the files import each other.

## Subdirectories

You can import files from the current directory or from subdirectories, but if importing from a
subdirectory you can only import `main.kcl`. This allows you to make functions
that are public to the directory, but not exposed to the parent directory. This
is useful when building abstractions.

But what if you want to have something defined in a non-main file in a
subdirectory and export it to the parent directory?

You can re-export items that are imported by using `export import`.

```kcl,norun
// part/public.kcl
@settings(kclVersion = 3.0)
export size = 5mm

// part/main.kcl
@settings(kclVersion = 3.0)
export import size from "public.kcl"

// main.kcl
@settings(kclVersion = 3.0)
import size from "part/main.kcl"
```

Anything that can be imported can be re-exported in this way.

---

## Functions vs `clone`

There are two common patterns for re‑using geometry:

1. **Wrap the construction in a function** – flexible and fully parametric.
2. **Duplicate an existing object with `clone`** – lightning‑fast, but an exact
   duplicate.

### Parametric function example

```kcl
fn cube(height) {
  sketch001 = sketch(on = XY) {
    line1 = line(start = [var 0mm, var 0mm], end = [var 0mm, var 3mm])
    coincident([line1.start, ORIGIN])
    line2 = line(start = [var 0mm, var 3mm], end = [var 3mm, var 3mm])
    coincident([line1.end, line2.start])
    line3 = line(start = [var 3mm, var 3mm], end = [var 3mm, var 0mm])
    coincident([line2.end, line3.start])
    line4 = line(start = [var 3mm, var 0mm], end = [var 0mm, var 0mm])
    coincident([line3.end, line4.start])
    coincident([line4.end, line1.start])
  }
  region001 = region(segments = [sketch001.line1, sketch001.line2])
  return extrude(region001, length = height)
}

myCube = cube(height = 2)
```

*Pros*
- Any argument can be a parameter – size, position, appearance, etc.
- Works great inside loops, arrays, or optimisation sweeps.

*Cons*
- Every invocation rebuilds the entire feature tree.
- **Slower** than a straight duplicate – each call is its own render job.

### `clone` example

```kcl
sketch003 = sketch(on = -XZ) {
  circle1 = circle(start = [var 10mm, var 0mm], center = [var 0mm, var 0mm])
}
region001 = region(segments = [sketch003.circle1])
sketch001 = extrude(region001, length = 5)
  |> appearance(color = "#ff0000", metalness = 90, roughness = 90)

sketch002 = clone(sketch001) // ✓ instant copy
```

*Pros*
- Roughly an O(1) operation – we just duplicate the underlying engine handle.
- Perfect when you need ten identical bolts or two copies of the same imported STEP file.

*Cons*
- **Not parametric** – the clone is exactly the same shape as the source.
- If you need to tweak dimensions per‑instance, you’re back to a function.

> **Rule of thumb** – Reach for `clone` when the geometry is already what you want. Reach for a function when you need customisation.

---

## Module‑level parallelism

Under the hood, the Design Studio runs **every module in parallel** where it can. This means:

- The top‑level code of `foo.kcl`, `bar.kcl`, and `baz.kcl` all start executing immediately and concurrently.
- Imports that read foreign files (STEP/OBJ/…) overlap their I/O and background render.
- CPU‑bound calculations in separate modules get their own worker threads.

### Why modules beat one‑big‑file

If you shoe‑horn everything into `main.kcl`, each statement runs sequentially:

```kcl,norun
import "big.step" as gizmo  // blocks main while reading

gizmo |> translate(x=50)    // blocks again while waiting for render
```

Split `gizmo` into its own file and the read/render can overlap whatever else `main.kcl` is doing.

```kcl,norun
// gizmo.kcl                   (worker A)
@settings(kclVersion = 3.0)
import "big.step"

// main.kcl                    (worker B)
@settings(kclVersion = 3.0)
import "gizmo.kcl" as gizmo   // non‑blocking

// ... other setup ...

gizmo |> translate(x=50)      // only blocks here
```

### Gotcha: defining but **not** calling functions

Defining a function inside a module is instantaneous – we just record the byte‑code. The heavy lifting happens when the function is **called**. So:

```kcl,norun
// util.kcl
export fn makeBolt(size) {
  /* … expensive CAD … */
}
```

If `main.kcl` waits until the very end to call `makeBolt`, *none* of that work was parallelised – you’ve pushed the cost back onto the serial tail of your script.

**Better:** call it early or move the invocation into another module.

```kcl,norun
// bolt_instance.kcl
import makeBolt from "util.kcl"
bolt = makeBolt(size = 5mm)
bolt
```

Now `main.kcl` can `import "bolt_instance.kcl" as bolt` and get the result that was rendered while it was busy doing other things.

---

## Whole module import

You can also import the whole module. This is useful if you want to use the
result of a module as a variable, like a part.

```kcl,norun
import "cube.kcl"
cube
  |> translate(x=10)
```

This imports the whole module and makes it available as `cube`. You can then
use it like any other object. The `cube` variable is now a reference to the
result of the module. This means that if you change the module, the `cube`
variable will change as well.

A module can define multiple top-level bodies. A whole-module import exposes
the module's final value; it does not collect every body automatically. The
last expression or variable definition determines that value.

When the bodies should form one fused part, use
[`union`](/docs/kcl-std/functions/std-solid-union). For example, these are
equivalent ways to make the union the module's final value:

```kcl,norun
// After creating cube and cube2:
myUnion = union([cube, cube2])
```

```kcl,norun
// After creating cube and cube2:
union([cube, cube2])
```

You can also end with the variable's name after defining it:

```kcl,norun
// After creating cube and cube2:
myUnion = union([cube, cube2])
myUnion
```

To keep multiple bodies separate, make an array the module's final value.
For example, `parts.kcl` defines two bodies and exports them individually
while also returning them together:

```kcl,norun
// parts.kcl
@settings(kclVersion = 3.0)

profile = sketch(on = XY) {
  rim = circle(start = [var 5mm, var 0mm], center = [var 0mm, var 0mm])
  coincident([rim.center, ORIGIN])
  radius(rim) == 5mm
  horizontal([rim.center, rim.start])
}

export leftBody = extrude(region(segments = [profile.rim]), length = 5mm)
export rightBody = clone(leftBody)
  |> translate(x = 20mm)

allBodies = [leftBody, rightBody]
```

A whole-module import lets `main.kcl` move both bodies together:

```kcl,norun
// main.kcl
@settings(kclVersion = 3.0)
import "parts.kcl" as parts

movedTogether = parts |> translate(y = 15mm)
```

If the bodies need different placements, import their exported names instead:

```kcl,norun
// main.kcl
@settings(kclVersion = 3.0)
import leftBody, rightBody from "parts.kcl"

movedLeft = leftBody |> translate(y = 15mm)
movedRight = rightBody |> translate(y = 20mm)
```

The name of the file or subdirectory is used as the name of the variable within the importing program.
An alias is the local variable name you choose after `as`, such as `block` below.

```kcl,norun
import "cube.kcl"                // Introduces a new variable called `cube`.
import "cube.kcl" as block       // Introduces a new variable called `block`.
import "cube/main.kcl"           // Introduces a new variable called `cube`.
import "cube/main.kcl" as block  // Introduces a new variable called `block`.
```

If the filename includes hyphens (`-`) or starts with an underscore (`_`), then you must specify a
variable name.

---

## Multiple instances of the same import

Whether you are importing a file from another CAD system or a KCL file, that
file represents object(s) in memory. If you import the same file multiple times,
it will only be rendered once.

If you want to have multiple instances of the same object, you can use the
[`clone`](/docs/kcl-std/functions/std-clone) function. This will render a new instance of the object in memory.

```kcl,norun
import cube from "cube.kcl"

cube  
  |> translate(x=10)
clone(cube)
  |> translate(x=20)
```

In the sample above, the `cube` object is imported from a KCL file. The first
instance is translated 10 units in the x direction. The second instance is
cloned and translated 20 units in the x direction. The two instances are now
separate objects in memory, and can be manipulated independently.

Here is an example with a file from another CAD system:

```kcl
import "tests/inputs/cube.step"

cube
  |> translate(x=10)
clone(cube)
  |> translate(x=20)
```
