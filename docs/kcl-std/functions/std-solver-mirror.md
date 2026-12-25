---
title: "solver::mirror"
subtitle: "Function in std::solver"
excerpt: "Constrain pairs of sketch elements to be complete reflections across a line."
layout: manual
---

Constrain pairs of sketch elements to be complete reflections across a line.

```kcl
solver::mirror(
  @input: [[Segment; 2]; 1+],
  axis: Segment,
)
```

Each pair contains an original element and its mirrored mate of the same kind.
Points, lines, arcs, circles, and control point splines are supported. All
corresponding points are reflected, including endpoints and spline controls.
Mirrored arcs must use the opposite `direction` from their original arcs.

The elements remain ordinary editable sketch geometry. Zoo Design Studio can
break a mirror group into independent symmetric mates without deleting them.

### Arguments

| Name | Type | Description | Required |
|----------|------|-------------|----------|
| `input` | [[[`Segment`](/docs/kcl-std/types/std-types-Segment); 2]; 1+] | Original and mirrored element pairs. Each pair must contain the same kind. | Yes |
| `axis` | [`Segment`](/docs/kcl-std/types/std-types-Segment) | A nonzero line in this sketch to reflect across. | Yes |


### Examples

```kcl
profile = sketch(on = XY) {
  original = line(start = [var 2mm, var 1mm], end = [var 4mm, var 3mm])
  mate = line(start = [var -2mm, var 1mm], end = [var -4mm, var 3mm])
  axis = line(start = [0mm, -5mm], end = [0mm, 5mm], construction = true)
  mirror([[original, mate]], axis = axis)
}

```


![Rendered example of solver::mirror 0](/kcl-test-outputs/serial_test_example_fn_std-solver-mirror0.png)


