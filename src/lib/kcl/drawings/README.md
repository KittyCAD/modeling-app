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

## Drawing preview

Open `/?workspace=drawings.preview&pool=pr-N` on a development build with a matching
preview engine. The Tooling layout Area has its own KCL 4.0 preview files.
Press Series 08 is a synthetic review drawing. Its four hammer stations and four die stations use 52 turned bodies with face-attached labels.
Open two copies from the Area picker to compare edits. Set `showFlatness = true`
in `hammer1.kcl` to project the holder's 0.02 mm flatness frame in section A.
This sample supports face-attached tool numbers and flatness frames. General
GD&T symbols and off-center cuts on complex revolved bodies still need work. Choose **Edit KCL**
to edit any of the station files or the sheet, then **Render changes**.
Select a named view under **Sheet views** to inspect the pair, or its child
to center on the cut. **Save SVG** exports the sheet at its physical size.

For an ANSI B landscape sheet named `tools`, declare `toolsLayout` as in
[main.kcl](example/main.kcl). Each module exports a pair containing a named
view, the parent projection and a section record with a letter and cut projection.
For multiple bodies, map both calls over the same list of solids in the same
order, using a common frame for each view. Both the title block and station banks use [grid and cell](example/grid.kcl).
Column and row weights divide the available space. Entries start at row and
column 1. `across` and `down` span tracks. Each cell holds text, another grid
or a named view with its section. For example, `cell(sectionC, row = 3,
reverse = true, scale = 0.5)` puts the parent on the right at half scale and
keeps its section on the left. Resize a row in `main.kcl` to move both views.
Set `paper = 1` and `model = 2` to halve every pair and print `1:2` in the title block. Scale is physical and stays fixed when a cell shrinks. Allow room for the geometry.
Edit [title.kcl](example/title.kcl) to change the title grid.

The title block accepts KCL expressions returning strings or arrays of lines.
Separate revision and approval columns with a pipe. **Open bundle** accepts a
JSON object mapping filenames to KCL source strings, including `main.kcl`.
Review the files before rendering. Editing is in memory only.

The engine supplies per-body curves, cut loops and supported annotation
anchors. Inter-body occlusion, arbitrary oblique sections, and drafting-grade
dimension placement are outside this spike. Local evaluation without the
preview pool can show the title block and view hierarchy only.
