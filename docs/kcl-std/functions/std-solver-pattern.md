---
title: "solver::pattern"
subtitle: "Function in std::solver"
excerpt: "Repeat sketch elements along a line, arc, or circle in the same sketch."
layout: manual
---

Repeat sketch elements along a line, arc, or circle in the same sketch.

```kcl
solver::pattern(
  @input: [Segment; 1+],
  guide: Segment,
  count: number(_),
): [[Segment; 1+]; 2+]
```

Generate copies of the source elements, with 2 to 100 instances including
the originals. Points, lines, arcs, circles, and control point splines are supported.
The returned array is indexed by instance, then source element. Instance zero
contains the original elements; every other instance is relative to those originals.

Lines translate the copies evenly across their full length. Arcs rotate them
across their full directed sweep, including both ends. Circles rotate them
counterclockwise around a full turn without repeating the first placement.
The originals keep their positions. A line defines the translation vector;
arcs and circles define rotation around their centers without attaching the
source elements to the guide.

The guide remains live sketch geometry: dimensions applied before or after
this constraint can change the guide or the spacing between instances.

### Arguments

| Name | Type | Description | Required |
|----------|------|-------------|----------|
| `input` | [[`Segment`](/docs/kcl-std/types/std-types-Segment); 1+] | Source elements to repeat. | Yes |
| `guide` | [`Segment`](/docs/kcl-std/types/std-types-Segment) | A separate nonzero line, arc, or circle in this sketch. | Yes |
| `count` | [`number(_)`](/docs/kcl-std/types/std-types-number) | Total number of instances, including the originals. | Yes |

### Returns

[[[`Segment`](/docs/kcl-std/types/std-types-Segment); 1+]; 2+]


### Examples

```kcl
@settings(kclVersion = 3.0)

profile = sketch(on = XY) {
  guide = line(start = [0mm, 0mm], end = [var 20mm, 0mm], construction = true)
  original = line(start = [var 0mm, var 0mm], end = [var 0mm, var 3mm])
  instances = pattern([original], guide = guide, count = 3)
  distance([original.start, instances[1][0].start]) == 12mm
}

```




