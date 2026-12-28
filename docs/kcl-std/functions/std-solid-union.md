---
title: "union"
subtitle: "Function in std::solid"
excerpt: "Union two or more solids into a single solid."
layout: manual
---

Union two or more solids into a single solid.

```kcl
union(
  @solids: [Solid; 2+],
  tolerance?: number(Length),
  legacyMethod?: bool,
): [Solid; 1+]
```

This operation consumes every input solid. After it succeeds, the original
solid variables cannot be used in another modeling operation. Assign the
returned solid or solids to a new variable and use that result for any
subsequent operations.

Pass at least two solids in one array, as in `union([a, b])`.

### Arguments

| Name | Type | Description | Required |
|----------|------|-------------|----------|
| `solids` | [[`Solid`](/docs/kcl-std/types/std-types-Solid); 2+] | The solids to union. Every input solid is consumed by this operation. | Yes |
| `tolerance` | [`number(Length)`](/docs/kcl-std/types/std-types-number) | Defines the smallest distance below which two entities are considered coincident, intersecting, coplanar, or similar. For most use cases, it should not be changed from its default value of 10^-7 millimeters. | No |
| `legacyMethod` | [`bool`](/docs/kcl-std/types/std-types-bool) | **Deprecated as of KCL 2.0.** **Removed in KCL 3.0.** You probably shouldn't set this or care about this, it's for opting back into an older version of an engine algorithm. If true, revert to older engine SSI algorithm. Defaults to false. | No |

### Returns

[[`Solid`](/docs/kcl-std/types/std-types-Solid); 1+]


### Examples

```kcl
// Union two cubes using the stdlib functions.

fn cube(center, size) {
  return startSketchOn(XY)
    |> startProfile(at = [center[0] - size, center[1] - size])
    |> line(endAbsolute = [center[0] + size, center[1] - size])
    |> line(endAbsolute = [center[0] + size, center[1] + size])
    |> line(endAbsolute = [center[0] - size, center[1] + size])
    |> close()
    |> extrude(length = 10)
}

part001 = cube(center = [0, 0], size = 10)
part002 = cube(center = [7, 3], size = 5)
  |> translate(z = 1)

unionedPart = union([part001, part002])

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the union function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-solid-union0_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-solid-union0.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>

```kcl
// Union two cubes using operators.
// NOTE: This will not work when using codemods through the UI.
// Codemods will generate the stdlib function call instead.

fn cube(center, size) {
  return startSketchOn(XY)
    |> startProfile(at = [center[0] - size, center[1] - size])
    |> line(endAbsolute = [center[0] + size, center[1] - size])
    |> line(endAbsolute = [center[0] + size, center[1] + size])
    |> line(endAbsolute = [center[0] - size, center[1] + size])
    |> close()
    |> extrude(length = 10)
}

part001 = cube(center = [0, 0], size = 10)
part002 = cube(center = [7, 3], size = 5)
  |> translate(z = 1)

// This is the equivalent of: union([part001, part002])
unionedPart = part001 + part002

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the union function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-solid-union1_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-solid-union1.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>

```kcl
// Union two cubes using the more programmer-friendly operator.
// NOTE: This will not work when using codemods through the UI.
// Codemods will generate the stdlib function call instead.

fn cube(center, size) {
  return startSketchOn(XY)
    |> startProfile(at = [center[0] - size, center[1] - size])
    |> line(endAbsolute = [center[0] + size, center[1] - size])
    |> line(endAbsolute = [center[0] + size, center[1] + size])
    |> line(endAbsolute = [center[0] - size, center[1] + size])
    |> close()
    |> extrude(length = 10)
}

part001 = cube(center = [0, 0], size = 10)
part002 = cube(center = [7, 3], size = 5)
  |> translate(z = 1)

// This is the equivalent of: union([part001, part002])
// Programmers will understand `|` as a union operation, but mechanical engineers
// will understand `+`, we made both work.
unionedPart = part001 | part002

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the union function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-solid-union2_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-solid-union2.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>

```kcl
@settings(kclVersion = 3.0)

// Combine two overlapping blocks.
fn block(low, high, base) {
  outline = sketch(on = offsetPlane(XY, offset = base)) {
    bottom = line(start = low, end = [high[0], low[1]])
    right = line(start = [high[0], low[1]], end = high)
    top = line(start = high, end = [low[0], high[1]])
    left = line(start = [low[0], high[1]], end = low)
  }
  return extrude(region(segments = [outline.bottom, outline.right]), length = 10mm)
}

a = block(low = [-10mm, -10mm], high = [10mm, 10mm], base = 0mm)
b = block(low = [2mm, -2mm], high = [12mm, 8mm], base = 1mm)
combined = union([a, b])

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the union function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-solid-union3_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-solid-union3.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>


