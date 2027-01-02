---
title: "appearance"
subtitle: "Function in std::solid"
excerpt: "Set the appearance of a solid, imported geometry, or plane. This does not work on sketches or individual paths."
layout: manual
---

Set the appearance of a solid, imported geometry, or plane. This does not work on sketches or individual paths.

```kcl
appearance(
  @solids: [Solid; 1+] | ImportedGeometry | Plane,
  color: string,
  backfaceColor?: string,
  metalness?: number(_),
  roughness?: number(_),
  opacity?: number(_),
): [Solid; 1+] | ImportedGeometry | Plane
```

This will work on any solid, including extruded solids, revolved solids, and shelled solids.
For planes, `appearance` sets only `color` and `opacity`.

### Arguments

| Name | Type | Description | Required |
|----------|------|-------------|----------|
| `solids` | [[`Solid`](/docs/kcl-std/types/std-types-Solid); 1+] or [`ImportedGeometry`](/docs/kcl-std/types/std-types-ImportedGeometry) or [`Plane`](/docs/kcl-std/types/std-types-Plane) | The solid(s), imported geometry, or plane whose appearance is being set. | Yes |
| `color` | [`string`](/docs/kcl-std/types/std-types-string) | Color of the new material, a hex string like '#ff0000'. | Yes |
| `backfaceColor` | [`string`](/docs/kcl-std/types/std-types-string) | Backface color of the new material, a hex string like '#ff0000'. Applies to solids and imported geometry. | No |
| `metalness` | [`number(_)`](/docs/kcl-std/types/std-types-number) | Metalness of the new material, a percentage like 95.7. | No |
| `roughness` | [`number(_)`](/docs/kcl-std/types/std-types-number) | Roughness of the new material, a percentage like 95.7. | No |
| `opacity` | [`number(_)`](/docs/kcl-std/types/std-types-number) | Opacity ranges from 0 (fully transparent) to 100 (fully opaque). It defaults to 50 for planes and 100 for solids and imported geometry. | No |

### Returns

[[`Solid`](/docs/kcl-std/types/std-types-Solid); 1+] or [`ImportedGeometry`](/docs/kcl-std/types/std-types-ImportedGeometry) or [`Plane`](/docs/kcl-std/types/std-types-Plane)


### Examples

```kcl
// Add color to an extruded solid.
exampleSketch = startSketchOn(XZ)
  |> startProfile(at = [0, 0])
  |> line(endAbsolute = [10, 0])
  |> line(endAbsolute = [0, 10])
  |> line(endAbsolute = [-10, 0])
  |> close()

example = extrude(exampleSketch, length = 5)
  // There are other options besides 'color', but they're optional.
  |> appearance(color = '#ff0000')

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the appearance function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-solid-appearance0_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-solid-appearance0.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>

```kcl
// Add color to a revolved solid.
sketch001 = startSketchOn(XY)
  |> circle(center = [15, 0], radius = 5)
  |> revolve(angle = 360deg, axis = Y)
  |> appearance(color = '#ff0000', metalness = 90, roughness = 90)

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the appearance function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-solid-appearance1_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-solid-appearance1.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>

```kcl
// Add color to different solids.
fn cube(center) {
  return startSketchOn(XY)
    |> startProfile(at = [center[0] - 10, center[1] - 10])
    |> line(endAbsolute = [center[0] + 10, center[1] - 10])
    |> line(endAbsolute = [center[0] + 10, center[1] + 10])
    |> line(endAbsolute = [center[0] - 10, center[1] + 10])
    |> close()
    |> extrude(length = 10)
}

example0 = cube(center = [0, 0])
example1 = cube(center = [20, 0])
example2 = cube(center = [40, 0])

appearance(
  [example0, example1],
  color = '#ff0000',
  metalness = 50,
  roughness = 50,
)
appearance(
  example2,
  color = '#00ff00',
  metalness = 50,
  roughness = 50,
)

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the appearance function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-solid-appearance2_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-solid-appearance2.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>

```kcl
// You can set the appearance before or after you shell it will yield the same result.
// This example shows setting the appearance _after_ the shell.
firstSketch = startSketchOn(XY)
  |> startProfile(at = [-12, 12])
  |> line(end = [24, 0])
  |> line(end = [0, -24])
  |> line(end = [-24, 0])
  |> close()
  |> extrude(length = 6)

shell(firstSketch, faces = [END], thickness = 0.25)
  |> appearance(color = '#ff0000', metalness = 90, roughness = 90)

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the appearance function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-solid-appearance3_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-solid-appearance3.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>

```kcl
// You can set the appearance before or after you shell it will yield the same result.
// This example shows setting the appearance _before_ the shell.
firstSketch = startSketchOn(XY)
  |> startProfile(at = [-12, 12])
  |> line(end = [24, 0])
  |> line(end = [0, -24])
  |> line(end = [-24, 0])
  |> close()
  |> extrude(length = 6)
  |> appearance(color = '#ff0000', metalness = 90, roughness = 90)

shell(firstSketch, faces = [END], thickness = 0.25)

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the appearance function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-solid-appearance4_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-solid-appearance4.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>

```kcl
// Setting the appearance of a 3D pattern can be done _before_ or _after_ the pattern.
// This example shows _before_ the pattern.
exampleSketch = startSketchOn(XZ)
  |> startProfile(at = [0, 0])
  |> line(end = [0, 2])
  |> line(end = [3, 1])
  |> line(end = [0, -4])
  |> close()

example = extrude(exampleSketch, length = 1)
  |> appearance(color = '#ff0000', metalness = 90, roughness = 90)
  |> patternLinear3d(axis = [1, 0, 1], instances = 7, distance = 6)

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the appearance function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-solid-appearance5_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-solid-appearance5.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>

```kcl
// Setting the appearance of a 3D pattern can be done _before_ or _after_ the pattern.
// This example shows _after_ the pattern.
exampleSketch = startSketchOn(XZ)
  |> startProfile(at = [0, 0])
  |> line(end = [0, 2])
  |> line(end = [3, 1])
  |> line(end = [0, -4])
  |> close()

example = extrude(exampleSketch, length = 1)
  |> patternLinear3d(axis = [1, 0, 1], instances = 7, distance = 6)
  |> appearance(color = '#ff0000', metalness = 90, roughness = 90)

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the appearance function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-solid-appearance6_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-solid-appearance6.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>

```kcl
// Color the result of a 2D pattern that was extruded.
exampleSketch = startSketchOn(XZ)
  |> startProfile(at = [.5, 25])
  |> line(end = [0, 5])
  |> line(end = [-1, 0])
  |> line(end = [0, -5])
  |> close()
  |> patternCircular2d(
       center = [0, 0],
       instances = 13,
       arcDegrees = 360,
       rotateDuplicates = true,
     )

example = extrude(exampleSketch, length = 1)
  |> appearance(color = '#ff0000', metalness = 90, roughness = 90)

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the appearance function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-solid-appearance7_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-solid-appearance7.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>

```kcl
@settings(defaultLengthUnit = mm, kclVersion = 3.0)

sweepPath = sketch(on = XZ) {
  line1 = line(start = [var 0.05mm, var 0.05mm], end = [var 0.05mm, var 7.05mm])
  arc2 = arc(start = [var 0.05mm, var 7.05mm], end = [var -4.95mm, var 12.05mm], center = [var -4.95mm, var 7.05mm])
  coincident([line1.end, arc2.start])
  line3 = line(start = [var -4.95mm, var 12.05mm], end = [var -7.95mm, var 12.05mm])
  coincident([arc2.end, line3.start])
  arc4 = arc(start = [var -12.95mm, var 17.05mm], end = [var -7.95mm, var 12.05mm], center = [var -7.95mm, var 17.05mm])
  coincident([line3.end, arc4.end])
  line5 = line(start = [var -12.95mm, var 17.05mm], end = [var -12.95mm, var 24.05mm])
  coincident([arc4.start, line5.start])
}
pipeProfile = sketch(on = XY) {
  outerCircle = circle(start = [var 2mm, var 0mm], center = [var 0mm, var 0mm])
  innerCircle = circle(start = [var 1.5mm, var 0mm], center = [var 0mm, var 0mm])
}
pipeRegion = region(segments = [pipeProfile.outerCircle])
sweep(pipeRegion, path = sweepPath)
  |> appearance(color = "#ff0000", metalness = 50, roughness = 50)

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the appearance function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-solid-appearance8_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-solid-appearance8.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>

```kcl
// Change the appearance of an imported model.

import "tests/inputs/cube.sldprt" as cube

cube
  |> appearance(color = "#ff0000", metalness = 50, roughness = 50)

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the appearance function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-solid-appearance9_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-solid-appearance9.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>

```kcl
offsetPlane(XZ, offset = 4mm)
  |> appearance(color = "#ff0000", opacity = 50)

```


![Rendered example of appearance 10](/kcl-test-outputs/serial_test_example_fn_std-solid-appearance10.png)

```kcl
@settings(kclVersion = 3.0)

sketch001 = sketch(on = XY) {
  arc001 = arc(
    start = [var -2.88mm, var 2.53mm],
    end = [var 2.99mm, var -2.69mm],
    center = [var -2.21mm, var -2.63mm],
    direction = CW,
  )
}
extrude002 = extrude(sketch001.arc001, length = 5, bodyType = SURFACE)
  |> appearance(
       color = "#da4333",
       metalness = 90,
       roughness = 50,
       backfaceColor = "#ee00ff",
     )

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the appearance function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-solid-appearance11_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-solid-appearance11.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>


