---
title: "planarSurface"
subtitle: "Function in std::sketch"
excerpt: "Creates a planar surface bounded by body edges."
layout: manual
---

**WARNING:** This function is experimental and may change or be removed.

Creates a planar surface bounded by body edges.

```kcl
planarSurface(
  @curves: [Edge; 1+],
  tolerance?: number(Length),
): [Solid; 1+]
```

Pass a non-empty list of body edges from `edgeId(...)` that form one closed,
connected, coplanar boundary. Provide the edges in the order they connect.

### Arguments

| Name | Type | Description | Required |
|----------|------|-------------|----------|
| `curves` | [[`Edge`](/docs/kcl-std/types/std-types-Edge); 1+] | Body edges returned by `edgeId(...)` and enclosing one planar surface. | Yes |
| `tolerance` | [`number(Length)`](/docs/kcl-std/types/std-types-number) | Defines the smallest distance below which two entities are considered coincident, intersecting, coplanar, or similar. For most use cases, it should not be changed from its default value of 10^-7 millimeters. | No |

### Returns

[[`Solid`](/docs/kcl-std/types/std-types-Solid); 1+]


### Examples

```kcl
@settings(kclVersion = 3.0, experimentalFeatures = allow)

// In this example, we'll extrude a cylinder with no caps, then use
// `planarSurface` to create a separate surface for one cap.
sketch001 = sketch(on = XY) {
  circle1 = circle(start = [var 0.87mm, var 0.63mm], center = [var -1.35mm, var 3mm])
}
hidden001 = hide(sketch001)
region001 = region(point = [-3.5682909mm, 5.3681754mm], sketch = sketch001)
extrude001 = extrude(region001, length = -5, bodyType = SURFACE)
cap = planarSurface([
  edgeId(extrude001, closestTo = [1.9mm, 3mm, 0mm])
])

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the planarSurface function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-sketch-planarSurface0_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-sketch-planarSurface0.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>


