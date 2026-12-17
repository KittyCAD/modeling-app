---
title: "drawing::sheetLayout"
subtitle: "Function in std::drawing"
excerpt: "Group projected views on a sheet. The same placements can be reused on other sheets."
layout: manual
---

Group projected views on a sheet. The same placements can be reused on other sheets.

**Added in KCL 4.0.**

```kcl
drawing::sheetLayout(
  @sheet: Sheet,
  views: [any],
)
```



### Arguments

| Name | Type | Description | Required |
|----------|------|-------------|----------|
| `sheet` | [`Sheet`](/docs/kcl-std/types/std-drawing-Sheet) | Sheet that receives the views. | Yes |
| `views` | [[`any`](/docs/kcl-std/types/std-types-any)] | Ordered list of placements. | Yes |


### Examples

```kcl
@settings(kclVersion = "4.0-preview")

sheet = drawing::standardSheet(size = drawing::SheetSize::IsoA3, orientation = drawing::SheetOrientation::Landscape)
layout = drawing::sheetLayout(
  sheet,
  views = [
    drawing::place(view::Orientation::Front, at = [110mm, 70mm]),
    drawing::place(view::Orientation::Top, at = [110mm, 190mm])
  ],
)

```




