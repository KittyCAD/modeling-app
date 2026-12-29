---
title: "revolve"
subtitle: "Function in std::sketch"
excerpt: "Rotate a sketch around some provided axis, creating a solid from its extent."
layout: manual
---

Rotate a sketch around some provided axis, creating a solid from its extent.

```kcl
revolve(
  @sketches: [Sketch | Segment; 1+],
  axis: Axis2d | Edge | Segment | any,
  angle?: number(Angle),
  tolerance?: number(Length),
  symmetric?: bool,
  bidirectionalAngle?: number(Angle),
  tagStart?: TagDecl,
  tagEnd?: TagDecl,
  bodyType?: string,
): [Solid; 1+]
```

This, like extrude, is able to create a 3-dimensional solid from a
2-dimensional sketch. However, unlike extrude, this creates a solid
by using the extent of the sketch as its revolved around an axis rather
than using the extent of the sketch linearly translated through a third
dimension.

Revolve occurs around a local sketch axis rather than a global axis.
On the standard `XZ` plane, sketch Y points along world Z. Use `axis = Y`
to revolve around world Z. Passing `axis = Z` gives a zero vector because
a 2D axis ignores the Z component.

For an offset axis, use a coplanar line with `construction = false` or give
the origin and direction in sketch coordinates. Reversing the direction
reverses the sweep of a partial turn.

You can provide more than one sketch to revolve, and they will all be
revolved around the same axis.

**NOTE:** Currently,, revolved bodies don't support being scaled in a non-uniform
way (i.e. scaled differently along each axis).

### Arguments

| Name | Type | Description | Required |
|----------|------|-------------|----------|
| `sketches` | [[`Sketch`](/docs/kcl-std/types/std-types-Sketch) or [`Segment`](/docs/kcl-std/types/std-types-Segment); 1+] | The sketch or set of sketches that should be revolved, or solved sketch segments for a surface revolve. | Yes |
| `axis` | [`Axis2d`](/docs/kcl-std/types/std-types-Axis2d) or [`Edge`](/docs/kcl-std/types/std-types-Edge) or [`Segment`](/docs/kcl-std/types/std-types-Segment) or [`any`](/docs/kcl-std/types/std-types-any) | Axis of revolution. Can be an Axis2d, an Edge, a solved Segment, or an edge reference object. Edge reference objects use `sideFaces`, e.g. `{ sideFaces = [faceTag1, faceTag2] }`. | Yes |
| `angle` | [`number(Angle)`](/docs/kcl-std/types/std-types-number) | Angle to revolve (in degrees). Default is 360. | No |
| `tolerance` | [`number(Length)`](/docs/kcl-std/types/std-types-number) | Defines the smallest distance below which two entities are considered coincident, intersecting, coplanar, or similar. For most use cases, it should not be changed from its default value of 10^-7 millimeters. | No |
| `symmetric` | [`bool`](/docs/kcl-std/types/std-types-bool) | If true, the extrusion will happen symmetrically around the sketch. Otherwise, the extrusion will happen on only one side of the sketch. | No |
| `bidirectionalAngle` | [`number(Angle)`](/docs/kcl-std/types/std-types-number) | If specified, will also revolve in the opposite direction to 'angle' to the specified angle. If 'symmetric' is true, this value is ignored. | No |
| `tagStart` | [`TagDecl`](/docs/kcl-std/types/std-types-TagDecl) | A named tag for the face at the start of the revolve, i.e. the original sketch. | No |
| `tagEnd` | [`TagDecl`](/docs/kcl-std/types/std-types-TagDecl) | A named tag for the face at the end of the revolve. | No |
| `bodyType` | [`string`](/docs/kcl-std/types/std-types-string) | What type of body to produce (solid or surface). Defaults to "solid". | No |

### Returns

[[`Solid`](/docs/kcl-std/types/std-types-Solid); 1+]


### Examples

```kcl
part001 = startSketchOn(XY)
  |> startProfile(at = [4, 12])
  |> line(end = [2, 0])
  |> line(end = [0, -6])
  |> line(end = [4, -6])
  |> line(end = [0, -6])
  |> line(end = [-3.75, -4.5])
  |> line(end = [0, -5.5])
  |> line(end = [-2, 0])
  |> close()
  |> revolve(axis = Y) // default angle is 360deg

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the revolve function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-sketch-revolve0_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-sketch-revolve0.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>

```kcl
// A donut shape.
sketch001 = startSketchOn(XY)
  |> circle(center = [15, 0], radius = 5)
  |> revolve(angle = 360deg, axis = Y)

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the revolve function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-sketch-revolve1_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-sketch-revolve1.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>

```kcl
part001 = startSketchOn(XY)
  |> startProfile(at = [4, 12])
  |> line(end = [2, 0])
  |> line(end = [0, -6])
  |> line(end = [4, -6])
  |> line(end = [0, -6])
  |> line(end = [-3.75, -4.5])
  |> line(end = [0, -5.5])
  |> line(end = [-2, 0])
  |> close()
  |> revolve(axis = Y, angle = 180deg)

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the revolve function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-sketch-revolve2_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-sketch-revolve2.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>

```kcl
part001 = startSketchOn(XY)
  |> startProfile(at = [4, 12])
  |> line(end = [2, 0])
  |> line(end = [0, -6])
  |> line(end = [4, -6])
  |> line(end = [0, -6])
  |> line(end = [-3.75, -4.5])
  |> line(end = [0, -5.5])
  |> line(end = [-2, 0])
  |> close()
  |> revolve(axis = Y, angle = 180deg)

part002 = startSketchOn(part001, face = END)
  |> startProfile(at = [4.5, -5])
  |> line(end = [0, 5])
  |> line(end = [5, 0])
  |> line(end = [0, -5])
  |> close()
  |> extrude(length = 5)

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the revolve function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-sketch-revolve3_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-sketch-revolve3.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>

```kcl
box = startSketchOn(XY)
  |> startProfile(at = [0, 0])
  |> line(end = [0, 20])
  |> line(end = [20, 0])
  |> line(end = [0, -20])
  |> close()
  |> extrude(length = 20, tagEnd = $capEnd001)

sketch001 = startSketchOn(box, face = END)
  |> circle(center = [10, 10], radius = 4)
  |> revolve(angle = -90deg, axis = Y)

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the revolve function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-sketch-revolve4_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-sketch-revolve4.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>

```kcl
box = startSketchOn(XY)
  |> startProfile(at = [0, 0])
  |> line(end = [0, 20])
  |> line(end = [20, 0])
  |> line(end = [0, -20], tag = $revolveAxis)
  |> close()
  |> extrude(length = 20, tagEnd = $capEnd001)

sketch001 = startSketchOn(box, face = END)
  |> circle(center = [10, 10], radius = 4)
  |> revolve(angle = 90deg, axis = { sideFaces = [revolveAxis, capEnd001] })

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the revolve function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-sketch-revolve5_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-sketch-revolve5.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>

```kcl
box = startSketchOn(XY)
  |> startProfile(at = [0, 0])
  |> line(end = [0, 20])
  |> line(end = [20, 0])
  |> line(end = [0, -20], tag = $revolveAxis)
  |> close()
  |> extrude(length = 20, tagEnd = $capEnd001)

sketch001 = startSketchOn(box, face = END)
  |> circle(center = [10, 10], radius = 4)
  |> revolve(angle = 90deg, axis = { sideFaces = [revolveAxis, capEnd001] }, tolerance = 0.0001)

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the revolve function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-sketch-revolve6_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-sketch-revolve6.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>

```kcl
sketch001 = startSketchOn(XY)
  |> startProfile(at = [10, 0])
  |> line(end = [5, -5])
  |> line(end = [5, 5])
  |> line(endAbsolute = [profileStartX(%), profileStartY(%)])
  |> close()

part001 = revolve(
  sketch001,
  axis = {
    direction = [0.0, 1.0],
    origin = [0.0, 0.0]
  },
)

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the revolve function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-sketch-revolve7_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-sketch-revolve7.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>

```kcl
// Revolve two sketches around the same axis.

sketch001 = startSketchOn(XY)
profile001 = startProfile(sketch001, at = [4, 8])
  |> xLine(length = 3)
  |> yLine(length = -3)
  |> xLine(length = -3)
  |> line(endAbsolute = [profileStartX(%), profileStartY(%)])
  |> close()

profile002 = startProfile(sketch001, at = [-5, 8])
  |> xLine(length = 3)
  |> yLine(length = -3)
  |> xLine(length = -3)
  |> line(endAbsolute = [profileStartX(%), profileStartY(%)])
  |> close()

revolve([profile001, profile002], axis = X)

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the revolve function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-sketch-revolve8_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-sketch-revolve8.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>

```kcl
// Revolve around a path that has not been extruded.

profile001 = startSketchOn(XY)
  |> startProfile(at = [0, 0])
  |> line(end = [0, 20], tag = $revolveAxis)
  |> line(end = [20, 0])
  |> line(end = [0, -20])
  |> close(%)

sketch001 = startSketchOn(XY)
  |> circle(center = [-10, 10], radius = 4)
  |> revolve(angle = 90deg, axis = revolveAxis)

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the revolve function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-sketch-revolve9_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-sketch-revolve9.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>

```kcl
// Revolve around a path that has not been extruded or closed.

profile001 = startSketchOn(XY)
  |> startProfile(at = [0, 0])
  |> line(end = [0, 20], tag = $revolveAxis)
  |> line(end = [20, 0])

sketch001 = startSketchOn(XY)
  |> circle(center = [-10, 10], radius = 4)
  |> revolve(angle = 90deg, axis = revolveAxis)

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the revolve function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-sketch-revolve10_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-sketch-revolve10.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>

```kcl
// Symmetrically revolve around a path.

profile001 = startSketchOn(XY)
  |> startProfile(at = [0, 0])
  |> line(end = [0, 20], tag = $revolveAxis)
  |> line(end = [20, 0])

sketch001 = startSketchOn(XY)
  |> circle(center = [-10, 10], radius = 4)
  |> revolve(angle = 90deg, axis = revolveAxis, symmetric = true)

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the revolve function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-sketch-revolve11_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-sketch-revolve11.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>

```kcl
// Bidirectional revolve around a path.

profile001 = startSketchOn(XY)
  |> startProfile(at = [0, 0])
  |> line(end = [0, 20], tag = $revolveAxis)
  |> line(end = [20, 0])

sketch001 = startSketchOn(XY)
  |> circle(center = [-10, 10], radius = 4)
  |> revolve(angle = 90deg, axis = revolveAxis, bidirectionalAngle = 50)

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the revolve function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-sketch-revolve12_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-sketch-revolve12.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>

```kcl
shellProfile = sketch(on = XY) {
  outerWall = line(start = [var 10mm, var 0mm], end = [var 10mm, var 5mm])
  connector = line(start = [var 10mm, var 5mm], end = [var 12mm, var 7mm])
  innerWall = line(start = [var 12mm, var 7mm], end = [var 15mm, var 6mm])
  coincident([outerWall.end, connector.start])
  coincident([connector.end, innerWall.start])
}

halfShell = revolve(
  [
    shellProfile.outerWall,
    shellProfile.innerWall
  ],
  axis = Y,
  bodyType = SURFACE,
  angle = 180deg,
)
closedShell = revolve(
  [
    shellProfile.outerWall,
    shellProfile.innerWall
  ],
  axis = Y,
  bodyType = SURFACE,
)
  |> translate(z = 30)

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the revolve function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-sketch-revolve13_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-sketch-revolve13.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>

```kcl
ringProfile = sketch(on = XZ) {
  edge1 = line(start = [var 4mm, var 0mm], end = [var 7mm, var 0mm])
  edge2 = line(start = [var 7mm, var 0mm], end = [var 7mm, var 4mm])
  edge3 = line(start = [var 7mm, var 4mm], end = [var 4mm, var 4mm])
  edge4 = line(start = [var 4mm, var 4mm], end = [var 4mm, var 0mm])
  coincident([edge1.end, edge2.start])
  coincident([edge2.end, edge3.start])
  coincident([edge3.end, edge4.start])
  coincident([edge4.end, edge1.start])
}

ringRegion = region(segments = [ringProfile.edge1, ringProfile.edge2])
ring = revolve(ringRegion, axis = Y)

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the revolve function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-sketch-revolve14_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-sketch-revolve14.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>

```kcl
// Sketch some disconnected lines in a sketch block.
originalSketch = sketch(on = YZ) {
  line1 = line(start = [var -5.33mm, var 3.69mm], end = [var -5.93mm, var -2.59mm])
  line2 = line(start = [var -0.9mm, var 0.63mm], end = [var 4.01mm, var 0.68mm])
}

// Revolve just one line in the sketch.
revolve(
  [originalSketch.line1],
  axis = Y,
  angle = 180deg,
  bodyType = SURFACE,
)
// Surface revolves of sketch blocks are non-destructive, so you can keep revolving
// the same line again.
revolve(
  [originalSketch.line1],
  axis = Y,
  angle = -90deg,
  bodyType = SURFACE,
)

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the revolve function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-sketch-revolve15_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-sketch-revolve15.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>

```kcl
// Use a solved constraint line as the axis of a revolve.
sketch001 = sketch(on = XZ) {
  line1 = line(start = [var -3.34mm, var -1.89mm], end = [var -1.62mm, var -1.89mm])
  line2 = line(start = [var -1.62mm, var -1.89mm], end = [var -1.62mm, var 0.56mm])
  line3 = line(start = [var -1.62mm, var 0.56mm], end = [var -3.34mm, var 0.56mm])
  line4 = line(start = [var -3.34mm, var 0.56mm], end = [var -3.34mm, var -1.89mm])
  coincident([line1.end, line2.start])
  coincident([line2.end, line3.start])
  coincident([line3.end, line4.start])
  coincident([line4.end, line1.start])
  parallel([line2, line4])
  parallel([line3, line1])
  perpendicular([line1, line2])
  horizontal(line3)
  line5 = line(start = [var 0.94mm, var -3.66mm], end = [var 0.05mm, var 4.57mm])
}
region001 = region(segments = [sketch001.line1, sketch001.line2])
revolve001 = revolve(region001, angle = 36deg, axis = sketch001.line5)

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the revolve function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-sketch-revolve16_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-sketch-revolve16.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>

```kcl
@settings(kclVersion = 3.0)

profile = sketch(on = XZ) {
  rim = circle(start = [12mm, 0mm], center = [10mm, 0mm])
}
disk = region(segments = [profile.rim])

// On XZ, axis = Y turns around world Z. Offset that axis by 2 mm along X.
offsetAxis = {
  origin = [2mm, 0mm],
  direction = [0, 1]
}
halfRing = revolve(disk, axis = offsetAxis, angle = 180deg)

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the revolve function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-sketch-revolve17_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-sketch-revolve17.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>


