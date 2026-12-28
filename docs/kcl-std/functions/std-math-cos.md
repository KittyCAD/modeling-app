---
title: "cos"
subtitle: "Function in std::math"
excerpt: "Compute the cosine of a number."
layout: manual
---

Compute the cosine of a number.

```kcl
cos(@num: number(Angle)): number
```

Call `cos(30deg)` directly, without an import or a module prefix.

### Arguments

| Name | Type | Description | Required |
|----------|------|-------------|----------|
| `num` | [`number(Angle)`](/docs/kcl-std/types/std-types-number) | A number. | Yes |

### Returns

[`number`](/docs/kcl-std/types/std-types-number) - A number.


### Examples

```kcl
exampleSketch = startSketchOn(XZ)
  |> startProfile(at = [0, 0])
  |> angledLine(angle = 30deg, length = 3 / cos(30deg))
  |> yLine(endAbsolute = 0)
  |> close()

example = extrude(exampleSketch, length = 5)

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the cos function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-math-cos0_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-math-cos0.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>


