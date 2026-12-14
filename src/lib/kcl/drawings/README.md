# Drawings

The Drawings editor mode displays paper sheets declared in KCL, with sheet tabs,
pan and zoom controls, and rulers in the sheet's units. It evaluates the document
and its working imports using a geometry-only engine connection. Sign in to
open the view. Drawings follows the Automatically Render setting and the
**Render code** command.

Enable the project-shell and `drawings` feature flags, open a KCL file, and choose
**Drawings** from its editor mode menu. Drawing sheet declarations require KCL
4.0-preview:

```kcl
@settings(kclVersion = "4.0-preview")

portrait = drawing::standardSheet(
  size = drawing::SheetSize::IsoA4,
  orientation = drawing::SheetOrientation::Portrait,
)
landscape = drawing::standardSheet(
  size = drawing::SheetSize::AnsiA,
  orientation = drawing::SheetOrientation::Landscape,
)
detail = drawing::customSheet(
  width = 200mm,
  height = 12in,
  orientation = drawing::SheetOrientation::Landscape,
  name = "Assembly detail",
)
```

Each top-level sheet declaration becomes a tab. Paper sizes retain their physical
dimensions when the file uses a different default length unit. On a mixed-unit
sheet, each ruler uses the corresponding side's unit after applying the sheet's
orientation. The ruler corner reads `mixed`, with one unit label per axis next
to the corner.

This prototype shows paper and rulers; geometry projections and drawing
annotations are not implemented.
