---
title: "sketch"
subtitle: "Function in std::sketch"
excerpt: "Create a sketch on a plane or face by solving segments and constraints."
layout: manual
---

Create a sketch on a plane or face by solving segments and constraints.

```kcl
sketch(
  on: Sketch | Plane | Face,
  block: Block,
): any
```

For more info on how to use sketch-solve, see the [KCL
book](https://zoo.dev/docs/kcl-book/sketch2d_constraints.html).

Before KCL 4, sketch was a special built-in of the language.

### Arguments

| Name | Type | Description | Required |
|----------|------|-------------|----------|
| `on` | [`Sketch`](/docs/kcl-std/types/std-types-Sketch) or [`Plane`](/docs/kcl-std/types/std-types-Plane) or [`Face`](/docs/kcl-std/types/std-types-Face) | The surface to sketch on. | Yes |
| `block` | [`Block`](/docs/kcl-std/types/std-types-Block) | The block specifying the sketch segments and sketch constraints. Use trailing block syntax as in `sketch(on = XY) { }`. The contents of the curly braces are used for this argument. The [`solver` module](/docs/kcl-std/modules/std-solver) will be available within the block. | Yes |

### Returns

[`any`](/docs/kcl-std/types/std-types-any) - The [`any`](/docs/kcl-std/types/std-types-any) type is the type of all possible values in KCL. I.e., if a function accepts an argument with type [`any`](/docs/kcl-std/types/std-types-any), then it can accept any value.


### Examples

```kcl
@settings(kclVersion = "4.0-preview")

profile = sketch(on = XY) {
  rim = circle(center = [0mm, 0mm], start = [10mm, 0mm])
}
disk = extrude(region(segments = [profile.rim]), length = 3mm)

```


![Rendered example of sketch 0](/kcl-test-outputs/serial_test_example_fn_std-sketch-sketch0.png)


