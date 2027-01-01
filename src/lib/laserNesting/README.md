# Laser cutting

Open **Laser** on Home to experiment with three example profiles. In a project, execute a KCL file and choose **Laser** to extract the visible solids in that Modeling view. The command, workspace and button are provided by a Plankton plugin. Toggle **Laser cutting** in **Settings → Plugins** in development or a branch preview.

## Prepare the stock

- The planner reads tessellated solids from the current execution, aligns the thinnest matching pair of flat faces to the sheet, and checks their outlines and through holes. Check excluded bodies before exporting. It does not unfold bends, infer inside bend radii, or convert engraving and partial-depth cuts.
- Dimensions and tool offsets use millimeters. Stock width, height, material, margins, part gap, rotation, kerf and cutout nesting apply to the batch. Thickness comes from the model. Different thicknesses receive separate sheets. A rotation lock uses the extracted 2D axes. Verify the stock grain against those axes.
- Enter whole quantities up to 250 parts per batch. Set zero to omit a part. Choose **Nest parts** after changing inputs. Nesting searches deterministic contact positions and checks polygons for overlap and clearance. The search can miss tighter arrangements. It runs in a cancelable worker.
- Drag a part or enter X and Y for the lower left of its toolpath bounds. Positive Y goes up. Rotate, undo and redo individual placements. Repacking discards manual edits. **Cut order** highlights suggested paths from smallest enclosed area to largest so internal features precede outside cuts.

## Review the output

**Save DXF** and **Save SVG** export the current sheet at 1:1 scale. **Export all** creates a ZIP with both formats for every sheet, a JSON placement manifest and CSV reports for parts and stock. DXF uses millimeters and closed lightweight polylines on INNER and OUTER layers. SVG has a physical millimeter size and a Y-axis transform. The stock boundary, margin, part identifiers and visual guides stay out of the cut files.

At zero kerf, files contain nominal polygonal outlines. With a positive kerf the paths are offset by half the kerf, outward on outer profiles and inward on holes. Margin and separation account for the remaining half kerf on each side. Disable additional CAM compensation when importing these centerlines. The planner rejects collapsed features and unsupported corners.

These files require CAM review. Check mesh chord error against part tolerances, units, contour order, grain direction, clearance, kerf, lead-ins, tabs and machine parameters before fabrication. The plugin does not generate machine commands or send jobs to hardware.
