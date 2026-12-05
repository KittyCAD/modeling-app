---
title: "sketch"
subtitle: "Function in std::sketch"
excerpt: "Create a sketch on a plane or face by solving the segments and constraints in a block."
layout: manual
---

Create a sketch on a plane or face by solving the segments and constraints in a block.

**Added in KCL 4.0.**

```kcl
sketch(
  on: Sketch | Plane | Face,
  block: Block,
): any
```



### Arguments

| Name | Type | Description | Required |
|----------|------|-------------|----------|
| `on` | [`Sketch`](/docs/kcl-std/types/std-types-Sketch) or [`Plane`](/docs/kcl-std/types/std-types-Plane) or [`Face`](/docs/kcl-std/types/std-types-Face) |  | Yes |
| `block` | [`Block`](/docs/kcl-std/types/std-types-Block) | A code block and the lexical bindings it captured. Functions can store, return, and forward a block. Its consumer decides when to execute it. | Yes |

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


