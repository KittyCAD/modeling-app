# Export a KCL model to IFC4

IFC Model Tree is an opt-in preview. With access to `ifc_model_tree`, enable **IFC Model Tree** in **Settings → Plugins**. Open a KCL file and select **Model Tree** in the Area picker. In the legacy layout, open the Model Tree pane.

Choose **Write IFC** to download an IFC4 file with the assembly hierarchy, object classes, tags, properties and solid geometry. Geometry uses metres. A part's position is included in its mesh.

## Why IFC4?

The sample that the receiving team reviewed used IFC4. They confirmed the hierarchy matched their reference. The reference file used IFC2x3. The exporter has always written IFC4, including its triangulated geometry.

The receiving team maps IFC classes and properties into its plant design software and verifies the import. Opening a file in a viewer checks the exported model. It does not certify a particular downstream mapping. A request for an IFC2x3 writer would be separate work.
