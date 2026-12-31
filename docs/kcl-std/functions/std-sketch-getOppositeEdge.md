---
title: "getOppositeEdge"
subtitle: "Function in std::sketch"
excerpt: "Get the opposite edge to the edge given."
layout: manual
---

Get the opposite edge to the edge given.

```kcl
getOppositeEdge(@edge: TaggedEdge): Edge
```

Pass the original segment tag, such as `base.tags.front`. The [`Edge`](/docs/kcl-std/types/std-types-Edge) returned
by [getCommonEdge](/docs/kcl-std/functions/std-sketch-getCommonEdge) cannot
serve as a [`TaggedEdge`](/docs/kcl-std/types/std-types-TaggedEdge). For a fillet or chamfer on the opposite cap, you
can also select the edge by its [adjacent faces](/docs/kcl-lang/edge-references).

### Arguments

| Name | Type | Description | Required |
|----------|------|-------------|----------|
| `edge` | [`TaggedEdge`](/docs/kcl-std/types/std-types-TaggedEdge) | The tag of the edge you want to find the opposite edge of. | Yes |

### Returns

[`Edge`](/docs/kcl-std/types/std-types-Edge) - An edge of a solid.


### Examples

```kcl
exampleSketch = startSketchOn(XZ)
  |> startProfile(at = [0, 0])
  |> line(end = [10, 0])
  |> angledLine(angle = 60deg, length = 10)
  |> angledLine(angle = 120deg, length = 10)
  |> line(end = [-10, 0])
  |> angledLine(angle = 240deg, length = 10, tag = $referenceEdge)
  |> close()

example = extrude(exampleSketch, length = 5)
  |> fillet(radius = 3, tags = [getOppositeEdge(referenceEdge)])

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
  src="/kcl-test-outputs/models/serial_test_example_fn_std-sketch-getOppositeEdge1_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-sketch-getOppositeEdge1.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>


