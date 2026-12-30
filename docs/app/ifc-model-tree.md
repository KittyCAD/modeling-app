# Export a KCL model to IFC4

IFC Model Tree is an opt-in preview. With access to `ifc_model_tree`, enable **IFC Model Tree** in **Settings → Plugins**. Open a KCL file and select **Model Tree** in the Area picker. In the legacy layout, open the Model Tree pane.

Choose **Write IFC** to download an IFC4 file with the assembly hierarchy, object classes, tags, properties and solid geometry. Geometry uses metres. A part's position is included in its mesh.

## Try a pump

Paste this [example](../../src/lib/modelTree/starter.kcl) into a new KCL file and run it. The cylinder represents a pump.

```kcl
@settings(kclVersion = 3.0)

profile = sketch(on = XY) {
  rim = circle(center = [var 0mm, var 0mm], start = [var 20mm, var 0mm])
}
solid = extrude(region(segments = [profile.rim]), length = 80mm)
pump = {
  id = "pump1", kind = "Pump", name = "Feed pump", tag = "P-01",
  body = solid, properties = [{ key = "Standby", value = false }]
}
hall = {
  id = "hall", kind = "Building", name = "Hall", tag = "H",
  children = [pump]
}
ifcModel = {
  id = "plant", kind = "Project", name = "Plant", tag = "PL",
  children = [hall]
}
```

Open **Relations**, expand **Plant → Hall**, select **Feed pump** and choose **Edit properties**. Change the tag to `P-02` and select **Apply to KCL**. The pump declaration updates in the same file. **Types** groups all occurrences of a class. **Storeys** groups parts by floor.

- Use one `ifcModel` project. Nest buildings, optional storeys, assemblies and parts in `children`. Give each part its own solid in `body`.
- Give each occurrence a unique, stable `id`. Its `GlobalId` depends on the project and occurrence IDs. Its original ID is also available as `KclSourceId` in the `Zoo_Identification` property set.
- Edit literal names, tags, part classes and properties in local objects. To move a row, reference a named local object in `children` and declare it before its destination. Edit IDs, body references, imports and computed expressions in KCL.
- New properties in the tree start as text. Use an unquoted number or boolean in KCL to set its type. Editing the value in the tree preserves that type. For example, `"007"` stays text, `0.75` exports as a real number and `false` as a boolean. Include units in a text value when needed.

## Why IFC4?

The sample that the receiving team reviewed used IFC4. They confirmed the hierarchy matched their reference. The reference file used IFC2x3. The exporter has always written IFC4, including its triangulated geometry.

The receiving team maps IFC classes and properties into its plant design software and verifies the import. Opening a file in a viewer checks the exported model. It does not certify a particular downstream mapping. A request for an IFC2x3 writer would be separate work.

## Check a download in BIMvision

1. Open the [two beams example](../../src/lib/modelTree/fixtures/two-beams.kcl) in Studio and choose **Write IFC**. Open the downloaded file in BIMvision.
2. Follow **Test project → Hall → Frame → Members**. Select each rail and check its own tag (`B1` or `B2`), `KclSourceId` (`left` or `right`) and `GlobalId`.
3. Check that the rails are 40 mm long, with their centres 10 mm apart along X. The IFC length unit is the metre.
4. Change the extrusion length to 60 mm in KCL and export again. Check the new length, unchanged spacing and the same two tags and GlobalIds.
