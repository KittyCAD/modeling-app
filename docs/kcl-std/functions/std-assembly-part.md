---
title: "assembly::part"
subtitle: "Function in std::assembly"
excerpt: "Create a Part by consuming a solid. Finish modeling the solid before calling `part()` because it cannot be reused afterward. Parts can be instanced in Assembly blocks."
layout: manual
---

Create a Part by consuming a solid. Finish modeling the solid before calling `part()` because it cannot be reused afterward. Parts can be instanced in Assembly blocks.

**Added in KCL 4.0.**

```kcl
assembly::part(@body: Solid): Part
```



### Arguments

| Name | Type | Description | Required |
|----------|------|-------------|----------|
| `body` | [`Solid`](/docs/kcl-std/types/std-types-Solid) | A solid is a collection of extruded surfaces. | Yes |

### Returns

[`Part`](/docs/kcl-std/types/std-assembly-Part) - An abstract definition of a Part for use in one or more Assemblies. A Part cannot be modified after it is defined. This guarantees that all PartInstances of the same Part remain identical to each other. To alter the topology of a Part, edit the source Solid prior to defining the Part.


### Examples

```kcl
@settings(kclVersion = "4.0-preview")

blockProfile = sketch(on = XY) {
  edge1 = line(start = [var 0mm, var 0mm], end = [var 6mm, var 0mm])
  edge2 = line(start = [var 6mm, var 0mm], end = [var 6mm, var 4mm])
  edge3 = line(start = [var 6mm, var 4mm], end = [var 0mm, var 4mm])
  edge4 = line(start = [var 0mm, var 4mm], end = [var 0mm, var 0mm])
  coincident([edge1.end, edge2.start])
  coincident([edge2.end, edge3.start])
  coincident([edge3.end, edge4.start])
  coincident([edge4.end, edge1.start])
  horizontal(edge1)
  vertical(edge2)
  horizontal(edge3)
  vertical(edge4)
}

block = extrude(region(segments = [blockProfile.edge1, blockProfile.edge2]), length = 3, tagEnd = $top)
myPart = assembly::part(block)

```




