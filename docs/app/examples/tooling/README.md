# Tooling layout

Open `/tooling.html` on this branch’s Vercel preview to try the sample without a Zoo account. For the full Studio workspace, open `/?workspace=tooling` or pick **Tooling layout** from an Area header. The sample uses eight synthetic assemblies. It evaluates KCL locally and projects their GLBs in the browser.

1. Double-click **Section C-C** in the views list. Move **Cut position** and watch the arrows on the parent view, the hatch and the tool numbers. Drag either view to move it. **Fit sheet** brings back the full layout.
2. Click **Edit title block & revisions**. Change a cell or add an entry in `border.kcl`, then click **Run KCL**. Each title row has its own height and relative column widths. Each revision entry needs one value per column.
3. Click **Views** and **Export pair**. The ZIP contains the selected KCL module, its shared profile helper and a GLB. Edit a tool number in the module and use **Import ZIP** to replace that station. The preview rebuilds the GLB from the KCL profile.
4. **Edit KCL** opens `main.kcl`. It imports each named parent and section together and places them with the sample’s local `sheetLayout` function. Centers are in millimeters from the top left. Moving a view updates these values. Edit calculated positions in KCL.

**Project** downloads all the sources and GLBs. **Export SVG** saves the current sheet. Each Area has its own sample. Download your changes before closing the Area or reloading Studio.

## Where the labels come from

Select **Section A-A**, open **hammer1.kcl**, change `H1-100-02` and click **Run KCL**. Each tool number goes into a model `gdt::annotation` in `turned.kcl`. The drawing looks up the annotation’s target face on the evaluated solid and projects the label when that face belongs to the assembly. It only stores placement and visibility settings for the view.

To try a second label on the same part, insert this after the holder definition in `hammer1.kcl`.

```kcl
gdt::annotation(faces = [holder.body.sketch.tags.land], annotation = "LAND-01",
  framePlane = YZ, framePosition = [7, 9], fontSize = 3mm)
```

Run the model, then delete the new annotation and run it again. The label appears and disappears without editing the sheet. **GD&T** toggles the display of annotations for that section. Only face-attached tool text and flatness frames are supported in this sample.

## What this demonstrates

The drawing records are a prototype convention. Each station exports a Front parent, a Left or Right section and a list of parts. The section uses the named view's visibility settings for tool annotations and flatness frames. A pair ZIP updates the matching module in the sample and keeps the existing sheet placement.

`turned.kcl` uses eight points per radial profile. The frontend revolves those same points into a mesh for projection. Arbitrary KCL solids and changes to the helper's modeling operations are outside this preview. Curves, hidden edges, section cuts and leader attachments are approximate. Use the sheet for review only.
