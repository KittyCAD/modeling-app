---
title: "solver::patternMate"
subtitle: "Function in std::solver"
excerpt: "Retain one source/copy relationship after breaking a sketch pattern."
layout: manual
---

Retain one source/copy relationship after breaking a sketch pattern.

```kcl
solver::patternMate(
  @input: [Segment; 2],
  guide: Segment,
  fraction: [number(_); 2],
)
```

The fraction is an exact pair of integers: instance index and span divisions.
Lines and arcs use one fewer division than the original instance count;
circles use the instance count. This constraint keeps the guide live without
anchoring the source again. Zoo Design Studio creates these mates when a
pattern group is broken or one of its members is deleted.

### Arguments

| Name | Type | Description | Required |
|----------|------|-------------|----------|
| `input` | [[`Segment`](/docs/kcl-std/types/std-types-Segment); 2] | An original element and its copy of the same kind. | Yes |
| `guide` | [`Segment`](/docs/kcl-std/types/std-types-Segment) | The original pattern's line, arc, or circle guide. | Yes |
| `fraction` | [[`number(_)`](/docs/kcl-std/types/std-types-number); 2] | The instance index and number of divisions, as positive integers. | Yes |


### Examples

```kcl
@settings(kclVersion = 3.0)

profile = sketch(on = XY) {
  guide = line(start = [0mm, 0mm], end = [var 20mm, 0mm], construction = true)
  original = point(at = [var 0mm, var 0mm])
  copy = point(at = [var 10mm, var 0mm])
  coincident([original, guide.start])
  patternMate([original, copy], guide = guide, fraction = [1, 2])
}

```




