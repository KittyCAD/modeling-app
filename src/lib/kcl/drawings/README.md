# Drawings

The Drawings editor mode displays paper sheets declared in KCL, with sheet tabs,
pan and zoom controls, and rulers in the sheet's units.

A matching in-memory KCL evaluation can display sheets offline, even after
the last viewport closes. The cache is scoped to the current app session
and execution environment. A cache miss can reuse a compatible live model
or open a temporary geometry connection. Use **Reconnect** after a failed
connection. The selected sheet stays selected if it still exists.

With **Automatically Render** off, editing the file or a working import
leaves the old sheets visible and marks them out of date. **Render code**
updates all panes for the document. Each pane keeps its own selection and zoom.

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
