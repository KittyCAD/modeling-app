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

## Point-and-click editability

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

The same labeled and unlabeled argument rules apply to functions that create
geometry. This KCL 3.0 example uses a solver sketch inside a function; its
sketch is therefore not available for point-and-click editing:

```kcl
@settings(kclVersion = 3.0)

fn makeCylinder(outerRadius, height) {
  cylinderProfile = sketch(on = XY) {
    rim = circle(start = [var 5mm, var 0mm], center = [var 0mm, var 0mm])
    coincident([rim.center, ORIGIN])
    radius(rim) == outerRadius
    horizontal([rim.center, rim.start])
  }
  return extrude(region(segments = [cylinderProfile.rim]), length = height)
}

fn makeCylinderUnlabeled(@outerRadius, height) {
  return makeCylinder(outerRadius = outerRadius, height = height)
}

labeled = makeCylinder(outerRadius = 5mm, height = 8mm)
unlabeled = makeCylinderUnlabeled(3mm, height = 8mm)
  |> translate(x = 15mm)
```
