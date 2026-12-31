---
title: "Functions"
excerpt: "Documentation of the KCL language for the Zoo Design Studio."
layout: manual
---

We have support for defining your own functions. Functions can take in any
type of argument. Below is an example of the syntax:

```kcl
fn myFn(x) {
  return x
}
```

As you can see above `myFn` just returns whatever it is given.

KCL uses keyword arguments:

```kcl
// If you declare a function like this
fn add(left, right) {
  return left + right
}

// You can call it like this:
total = add(left = 1, right = 2)
```

Functions can also declare one *unlabeled* arg. If you do want to declare an unlabeled arg, it must be the first arg and prefixed with @, like this:

```kcl
// The @ indicates an argument is used without a label.
// Note that only the first argument can use @.
fn increment(@x) {
  return x + 1
}

fn add(@x, delta) {
  return x + delta
}

two = increment(1)
three = add(1, delta = 2)
```

## Functions in the feature tree

The feature tree shows each top-level **Function definition** in the current
file once. Double-click it to open the definition in the code editor. If
`boxes` and `boxes2` both call `stackBoxes` to make geometry, each has its
own **Function call** row showing `stackBoxes()`. Changing the definition
affects both calls.

## Point-and-click editability

Finish any active sketch, then double-click a custom function call in the
feature tree or choose **Edit** from its context menu. You can edit numbers,
booleans, and strings passed to the call, including calls to imported functions
in the current file. The dialog checks KCL syntax as you type. **Submit** saves
the changed arguments in one edit and renders the model. **Cancel** leaves the
code alone.

Use the code editor for omitted arguments, geometry, arrays, objects, and calls
inside function bodies. A call inside a function can run more than once, even
when the tree shows one row. Use the code editor to set an unlabeled input
in a pipeline to a bare variable name, which KCL can treat as shorthand.

The feature tree hides calls with no visible operations. If an edit turns
off the last operation in a call, use **Undo** or change the argument in
the code editor to bring the row back. With automatic rendering off, use
**Render code** after Undo to refresh the tree.

A valid expression can still cause an error when the model renders. For
example, a corner radius might be too large for the slab. Use **Undo** to
restore the previous arguments.

Custom functions are useful when the same parameterized feature needs to be
reused with different inputs. However, Zoo Design Studio's point-and-click
tools cannot currently edit sketches inside a custom function body.

Keep sketches at the top level when point-and-click editing is important. Use a
custom function when reuse is more important than point-and-click access to its
internal sketches. Repeating an identical body usually does not require a
custom function; use [`clone`](/docs/kcl-std/functions/std-clone),
[`patternLinear3d`](/docs/kcl-std/functions/std-solid-patternLinear3d), or
[`patternCircular3d`](/docs/kcl-std/functions/std-solid-patternCircular3d)
instead.

Below shows how a custom function must be called if it has a labeled argument, and another example with an unlabeled argument:

```
@settings(defaultLengthUnit = mm)

// All args must be labeled when calling (no @ on first param)
fn cube1(offsetX, offsetY, radius, length) {
  sketch001 = startSketchOn(XY)
    |> polygon(radius = radius, numSides = 4, center = [offsetX, offsetY])
  return extrude(sketch001, length = length)
}

// First arg may be unlabeled at call sites (because of @)
fn cube2(@offsetX, offsetY, radius, length) {
  sketch001 = startSketchOn(XY)
    |> polygon(radius = radius, numSides = 4, center = [offsetX, offsetY])
  return extrude(sketch001, length = length)
}

// Function Calls

// all labeled
testCube1 = cube1(
  offsetX = 0,
  offsetY = 6,
  radius = 5,
  length = 5,
)

// first unlabeled works here
testCube2 = cube2(
  0,
  offsetY = 10,
  radius = 5,
  length = 5,
)
```
