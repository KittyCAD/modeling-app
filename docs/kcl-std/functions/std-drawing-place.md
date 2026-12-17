---
title: "drawing::place"
subtitle: "Function in std::drawing"
excerpt: "Position a projected view by its center, measured right and down from the top left of the paper. Group placements with `drawing::sheetLayout`."
layout: manual
---

Position a projected view by its center, measured right and down from the top left of the paper. Group placements with `drawing::sheetLayout`.

**Added in KCL 4.0.**

```kcl
drawing::place(
  @projection: Orientation,
  at: Point2d,
  scale?: number,
  section?: number,
)
```



### Arguments

| Name | Type | Description | Required |
|----------|------|-------------|----------|
| `projection` | [`Orientation`](/docs/kcl-std/types/std-view-Orientation) | Orientation of the projected model. | Yes |
| `at` | [`Point2d`](/docs/kcl-std/types/std-types-Point2d) | Center of the view in paper coordinates. | Yes |
| `scale` | [`number`](/docs/kcl-std/types/std-types-number) | Paper length divided by model length. Omit or use zero to fit automatically. | No |
| `section` | [`number`](/docs/kcl-std/types/std-types-number) | Section depth as a percentage of model depth. Zero shows the uncut view. | No |


### Examples

```kcl
@settings(kclVersion = "4.0-preview")

front = drawing::place(view::Orientation::Front, at = [110mm, 70mm], scale = 0.75)

```




