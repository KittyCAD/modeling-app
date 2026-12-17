# Drawings

The Drawings File Area displays paper sheets declared in KCL, with sheet tabs,
pan and zoom controls, and rulers in the sheet's units. It evaluates the document
and its working imports using a geometry-only engine connection. Sign in to
open the view. Drawings follows the Automatically Render setting and the
**Render code** command.

Enable `zds_project_shell_refactor` and `drawings`, open a KCL file, and select
**Drawings** from an Area header. Drawing sheet declarations require KCL
4.0-preview.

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

## Mesh projection spike

Open the [flanged hub project](../../../../docs/app/examples/flanged-hub)
and select **Drawing Review**. The project workspace puts Modeling and Code
beside Drawings. Change `flangeRadius` and render the code to see the flange
update in both areas. Switch between **assembly** and **detail** to inspect
the two sheet layouts.

### Placement in KCL

Drag a view and release to write its center to `at` in the open KCL file.
One drag creates one undo step. Edit either coordinate in Code to move the
view on the next render. The origin matches the rulers at the top left.
X increases to the right and Y increases down the page. Use paper lengths
independent of the view scale. These preview functions require rebuilding
Wasm from this branch.

```kcl
assemblyLayout = drawing::sheetLayout(landscape, views = [
  drawing::place(view::Orientation::Front, at = [70mm, 50mm], scale = 0.75),
  drawing::place(view::Orientation::Top, at = [70mm, 130mm]),
])
```

Use one top-level layout per sheet. You can also name individual placements
or the list in KCL. A sheet without a layout starts with suggested views.
The first placement edit writes the list. Scale defaults to auto. A positive
`section` sets the cut depth in percent. Positions, direction, scale, section
depth, adding, removing and arranging views all edit KCL. Calculated positions
render normally. Change formulas in Code to preserve their dependencies.

**Import glTF** accepts a GLB or one glTF with its companion files. Drag a view
to move it, select a direction or section depth, and use **Arrange** to fit all
views again. **Use KCL model** returns all sheets to the current document.
**Export SVG** saves the active sheet at its declared paper size. Imported meshes
and presentation settings (shading, hidden lines, hatching, notes and title)
stay local to the current Drawings Area. Reimport a mesh after reloading.

Drawings exports its own completed geometry session as GLB. The browser
projects triangles in a worker and converts glTF meters to millimeters.
The spike leaves dimensions to future projection of model-based definition
(MBD) annotations. Curves, silhouettes, hidden edges and section hatching
are approximate. Use these sheets for reference only.
The importer limits a scene to 500,000 triangles.
