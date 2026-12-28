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

Use two adjacent faces from the same sketch. Name an extrusion cap with
`tagStart` or `tagEnd` because `START` and `END` cannot be used here.
The result is an [`Edge`](/docs/kcl-std/types/std-types-Edge). [getOppositeEdge](/docs/kcl-std/functions/std-sketch-getOppositeEdge)
takes the original segment tag (a [`TaggedEdge`](/docs/kcl-std/types/std-types-TaggedEdge)) instead.

### Arguments

| Name | Type | Description | Required |
|----------|------|-------------|----------|
| `faces` | [[`TaggedFace`](/docs/kcl-std/types/std-types-TaggedFace); 2] | The tags of the faces you want to find the common edge between. | Yes |

### Returns

[`Edge`](/docs/kcl-std/types/std-types-Edge) - An edge of a solid.


### Examples

```kcl
@settings(defaultLengthUnit = mm, kclVersion = 3.0)

scale = 20mm
partSketch = sketch(on = XY) {
  left = line(start = [var 0mm, var 0mm], end = [var 0mm, var 20mm])
  top = line(start = [var 0mm, var 20mm], end = [var 20mm, var 20mm])
  right = line(start = [var 20mm, var 20mm], end = [var 20mm, var 0mm])
  line0 = line(start = [var 20mm, var 0mm], end = [var 0mm, var 0mm])
  coincident([left.end, top.start])
  coincident([top.end, right.start])
  coincident([right.end, line0.start])
  coincident([line0.end, left.start])
}
partRegion = region(segments = [partSketch.left, partSketch.top])
part001 = extrude(partRegion, length = scale, tagEnd = $end0)
  |> chamfer(length = 10mm, tags = [getOppositeEdge(partRegion.tags.line0)], tag = $chamfer0)

// Select the edge shared by the chamfer and the extrusion's end face.
commonEdge = { sideFaces = [chamfer0, end0] }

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
  src="/kcl-test-outputs/models/serial_test_example_fn_std-sketch-getCommonEdge1_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-sketch-getCommonEdge1.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>


