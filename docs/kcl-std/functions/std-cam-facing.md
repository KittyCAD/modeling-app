---
title: "cam::facing"
subtitle: "Function in std::cam"
excerpt: "Preview parallel passes on a planar face. For example, use `cam::facing(top, motion = cam::Motion::SCurve)` with an extrusion's end tag."
layout: manual
---

**WARNING:** This function is experimental and may change or be removed.

Preview parallel passes on a planar face. For example, use `cam::facing(top, motion = cam::Motion::SCurve)` with an extrusion's end tag.

```kcl
cam::facing(
  @face: any,
  motion: Motion,
): Facing
```



### Arguments

| Name | Type | Description | Required |
|----------|------|-------------|----------|
| `face` | [`any`](/docs/kcl-std/types/std-types-any) | A face, face UUID from a solid's faces, or face tag. | Yes |
| `motion` | [`Motion`](/docs/kcl-std/types/std-cam-Motion) | The motion pattern to preview. | Yes |

### Returns

[`Facing`](/docs/kcl-std/types/std-cam-Facing) - An opaque operation for the CAM Area.



