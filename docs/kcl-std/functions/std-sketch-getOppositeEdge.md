---
title: "getOppositeEdge"
subtitle: "Function in std::sketch"
excerpt: "Get the edge opposite a tagged edge."
layout: manual
---

Get the edge opposite a tagged edge.

```kcl
getOppositeEdge(@edge: TaggedEdge): Edge
```

Pass a [`TaggedEdge`](/docs/kcl-std/types/std-types-TaggedEdge), such as a segment tag from an extruded region.
[getCommonEdge](/docs/kcl-std/functions/std-sketch-getCommonEdge) returns
an [`Edge`](/docs/kcl-std/types/std-types-Edge), so its result cannot be passed to `getOppositeEdge`.

On a straight extrusion, the edge opposite the original sketch segment
runs along the end cap. For a fillet or chamfer, select that edge directly
with [sideFaces](/docs/kcl-lang/edge-references).

### Arguments

| Name | Type | Description | Required |
|----------|------|-------------|----------|
| `edge` | [`TaggedEdge`](/docs/kcl-std/types/std-types-TaggedEdge) | The tag of the edge you want to find the opposite edge of. | Yes |

### Returns

[`Edge`](/docs/kcl-std/types/std-types-Edge) - An edge of a solid.


### Examples

```kcl
@settings(kclVersion = 3.0)

profile = sketch(on = XY) {
  front = line(start = [0mm, 0mm], end = [20mm, 0mm])
  right = line(start = [20mm, 0mm], end = [20mm, 20mm])
  back = line(start = [20mm, 20mm], end = [0mm, 20mm])
  left = line(start = [0mm, 20mm], end = [0mm, 0mm])
}
base = region(segments = [profile.front, profile.right])
block = extrude(base, length = 20mm, tagEnd = $top)

opposite = getOppositeEdge(base.tags.front)

// Round the same edge using its two adjacent faces.
rounded = fillet(block, edges = [{ sideFaces = [base.tags.front, top] }], radius = 3mm)

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the getOppositeEdge function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-sketch-getOppositeEdge0_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-sketch-getOppositeEdge0.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>


