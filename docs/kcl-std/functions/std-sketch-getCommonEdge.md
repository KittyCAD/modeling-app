---
title: "getCommonEdge"
subtitle: "Function in std::sketch"
excerpt: "Get the shared edge between two faces."
layout: manual
---

Get the shared edge between two faces.

```kcl
getCommonEdge(faces: [TaggedFace; 2]): Edge
```

The two faces must share an edge and come from the same original sketch.
For an extrusion, name the cap with `tagEnd` or `tagStart`. The `START` and
`END` shortcuts are invalid here.

The result is an [`Edge`](/docs/kcl-std/types/std-types-Edge). [getOppositeEdge](/docs/kcl-std/functions/std-sketch-getOppositeEdge)
requires a [`TaggedEdge`](/docs/kcl-std/types/std-types-TaggedEdge), so the two calls cannot be nested. To fillet or
chamfer a cap edge, use the two face tags directly in
[sideFaces](/docs/kcl-lang/edge-references).

### Arguments

| Name | Type | Description | Required |
|----------|------|-------------|----------|
| `faces` | [[`TaggedFace`](/docs/kcl-std/types/std-types-TaggedFace); 2] | The tags of the faces you want to find the common edge between. | Yes |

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

common = getCommonEdge(faces = [base.tags.front, top])

// Chamfer the same edge using its two adjacent faces.
beveled = chamfer(block, edges = [{ sideFaces = [base.tags.front, top] }], length = 3mm)

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the getCommonEdge function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-sketch-getCommonEdge0_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-sketch-getCommonEdge0.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>


