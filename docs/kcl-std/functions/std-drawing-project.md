---
title: "drawing::project"
subtitle: "Function in std::drawing"
excerpt: "Compute the projected curves of a body in the coordinate system of a plane."
layout: manual
---

Compute the projected curves of a body in the coordinate system of a plane.

**Added in KCL 4.0.**

```kcl
drawing::project(
  @body: Solid,
  plane: Plane,
  includeHidden?: bool,
  section?: bool,
  includeAnnotations?: bool,
): Projection
```

The viewing direction is opposite to the plane's normal.

### Arguments

| Name | Type | Description | Required |
|----------|------|-------------|----------|
| `body` | [`Solid`](/docs/kcl-std/types/std-types-Solid) | The body to project. | Yes |
| `plane` | [`Plane`](/docs/kcl-std/types/std-types-Plane) | The model-space origin and axes of the projection. | Yes |
| `includeHidden` | [`bool`](/docs/kcl-std/types/std-types-bool) | Whether to include curves obscured by the body. | No |
| `section` | [`bool`](/docs/kcl-std/types/std-types-bool) | Cut the body on the projection plane. | No |
| `includeAnnotations` | [`bool`](/docs/kcl-std/types/std-types-bool) | Project the body's visible model annotations. | No |

### Returns

[`Projection`](/docs/kcl-std/types/std-drawing-Projection) - An opaque orthographic projection of a body into a plane.


### Examples

```kcl
@settings(kclVersion = "4.0-preview")

profile = sketch(on = XY) {
  boundary = circle(start = [var 5mm, var 0mm], center = [var 0mm, var 0mm])
}
body = extrude(region(segments = [profile.boundary]), length = 10mm)
top = drawing::project(body, plane = XY)

```




