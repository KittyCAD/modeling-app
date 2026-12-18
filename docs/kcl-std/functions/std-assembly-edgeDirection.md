---
title: "assembly::edgeDirection"
subtitle: "Function in std::assembly"
excerpt: "Orient an anchor along an edge."
layout: manual
---

Orient an anchor along an edge.

**Added in KCL 4.0.**

```kcl
assembly::edgeDirection(@edge: Edge): AnchorOrientation
```

The orientation retains the edge so its direction can be evaluated at the
point on the edge closest to the anchor location.

### Arguments

| Name | Type | Description | Required |
|----------|------|-------------|----------|
| `edge` | [`Edge`](/docs/kcl-std/types/std-types-Edge) | The edge that determines the anchor direction. | Yes |

### Returns

[`AnchorOrientation`](/docs/kcl-std/types/std-assembly-AnchorOrientation) - Specifies how the part geometry determines the direction of an anchor.


### Examples

```kcl
@settings(kclVersion = "4.0-preview")

profile = sketch(on = XY) {
  rim = circle(center = [0mm, 0mm], start = [10mm, 0mm])
}
disk = extrude(region(segments = [profile.rim]), length = 3mm)
topRim = edgeId(disk, closestTo = [10mm, 0mm, 3mm])
orientation = assembly::edgeDirection(topRim)

```




