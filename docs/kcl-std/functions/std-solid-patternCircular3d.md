---
title: "patternCircular3d"
subtitle: "Function in std::solid"
excerpt: "Repeat a solid or imported geometry along a circle or an arc."
layout: manual
---

Repeat a solid or imported geometry along a circle or an arc.

```kcl
patternCircular3d(
  @solids: [Solid; 1+] | ImportedGeometry,
  instances: number(_),
  axis: Axis3d | Point3d,
  center?: Point3d,
  arcDegrees?: number(deg),
  rotateDuplicates?: bool,
  useOriginal?: bool,
): [Solid | ImportedGeometry; 1+]
```

The required `instances` count includes the original. For example,
`patternCircular3d(pin, instances = 4, axis = Z)` places the original pin
and three copies around a full circle. Set `arcDegrees` to span a partial
circle. Use `rotateDuplicates` to control whether each copy turns as it
moves around the axis.

### Arguments

| Name | Type | Description | Required |
|----------|------|-------------|----------|
| `solids` | [[`Solid`](/docs/kcl-std/types/std-types-Solid); 1+] or [`ImportedGeometry`](/docs/kcl-std/types/std-types-ImportedGeometry) | The solid(s) or imported geometry to pattern. | Yes |
| `instances` | [`number(_)`](/docs/kcl-std/types/std-types-number) | The number of total instances. Must be greater than or equal to 1. This includes the original entity. For example, if instances is 2, there will be two copies -- the original, and one new copy. If instances is 1, this has no effect. | Yes |
| `axis` | [`Axis3d`](/docs/kcl-std/types/std-types-Axis3d) or [`Point3d`](/docs/kcl-std/types/std-types-Point3d) | The axis of the pattern. A 3D vector. | Yes |
| `center` | [`Point3d`](/docs/kcl-std/types/std-types-Point3d) | The center about which to make the pattern. This is a 3D vector. If not given, defaults to `[0, 0, 0]`. | No |
| `arcDegrees` | [`number(deg)`](/docs/kcl-std/types/std-types-number) | Angle spanned by the pattern. Must be positive. Defaults to `360deg` (a full circle). | No |
| `rotateDuplicates` | [`bool`](/docs/kcl-std/types/std-types-bool) | Whether or not to rotate the duplicates as they are copied. | No |
| `useOriginal` | [`bool`](/docs/kcl-std/types/std-types-bool) | If the target was sketched on an extrusion, setting this will use the original sketch as the target, not the entire joined solid. | No |

### Returns

[[`Solid`](/docs/kcl-std/types/std-types-Solid) or [`ImportedGeometry`](/docs/kcl-std/types/std-types-ImportedGeometry); 1+]


### Examples

```kcl
@settings(kclVersion = 3.0)

// Offset the pin from the Z axis so the four instances form a ring.
profile = sketch(on = XY) {
  rim = circle(start = [var 10mm, var 0mm], center = [var 8mm, var 0mm])
  horizontal([ORIGIN, rim.center])
  horizontalDistance([ORIGIN, rim.center]) == 8mm
  horizontal([rim.center, rim.start])
  radius(rim) == 2mm
}
pin = extrude(region(segments = [profile.rim]), length = 5mm)
pins = patternCircular3d(pin, instances = 4, axis = Z)

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the patternCircular3d function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-solid-patternCircular3d0_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-solid-patternCircular3d0.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>

```kcl
@settings(kclVersion = 3.0)

// Specify the same axis as a vector and distribute four pins over a semicircle.
profile = sketch(on = XY) {
  rim = circle(start = [var 10mm, var 0mm], center = [var 8mm, var 0mm])
  horizontal([ORIGIN, rim.center])
  horizontalDistance([ORIGIN, rim.center]) == 8mm
  horizontal([rim.center, rim.start])
  radius(rim) == 2mm
}
pin = extrude(region(segments = [profile.rim]), length = 5mm)
pins = patternCircular3d(
  pin,
  instances = 4,
  axis = [0, 0, 1],
  arcDegrees = 180deg,
)

```


<model-viewer
  class="kcl-example"
  alt="Example showing a rendered KCL program that uses the patternCircular3d function"
  src="/kcl-test-outputs/models/serial_test_example_fn_std-solid-patternCircular3d1_output.glb"
  ar
  environment-image="/moon_1k.hdr"
  poster="/kcl-test-outputs/serial_test_example_fn_std-solid-patternCircular3d1.png"
  shadow-intensity="1"
  camera-controls
  touch-action="pan-y"
>
</model-viewer>


