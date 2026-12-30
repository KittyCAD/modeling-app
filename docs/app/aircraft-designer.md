# Aircraft Designer

1. Enable **User settings → Plugins → Aircraft Designer**.
2. Open a blank, writable KCL file. In the Area picker beside Modeling, select **Design → Aircraft Designer**. To keep your current panes, split an Area first and use the new pane.
3. Pick a survey UAV, sailplane, flying wing or sport plane and click **Create aircraft** once.
4. Drag **Wingspan** to see a temporary 3D preview in each Modeling pane showing this file. Release to write the new span to KCL. With automatic rendering on, Studio replaces the preview with the finished solids after the rebuild. With automatic rendering off, run Render to update the solids.

The preview uses the same dimensions and section profiles as the model. Wait for the finished solids before measuring or exporting. Flight sliders update estimates only. Airfoil rankings refresh after a drag.

Enter an exact value by typing a number and pressing Enter or leaving the field. Each slider drag takes one Undo step. Choosing a different template replaces the aircraft and its flight settings. Undo restores the previous design.

Aircraft Designer hides construction sketches and circular regions in the KCL. For an older generated file, click the selected **Skin** or **Structure** button once to hide the sketches without changing the model. If solid edges still obscure the wing surfaces, turn off **Highlight edges** in user settings. This display preference affects all models.

## Compare two designs

1. Choose **Pin design**. The comparison values and dashed power curve use this design as the baseline.
2. Change span, taper, sweep or twist under **Wing**. Under **Airframe**, adjust the body, tail, ribs and spar. Under **Flight**, enter cruise speed, total mass with battery, altitude, usable energy, drive efficiency and equivalent drag area.
3. Open **Polars** to compare root and tip lift or drag at different angles of attack. Match Reynolds numbers to isolate the airfoil change.
4. Choose **Rank airfoils → Search 1,024 pairs**. Select **Use** next to a candidate. The first 12 matches are ordered by estimated electrical power at your selected cruise speed. **Download all pairs CSV** includes rejected combinations.
5. Check the change in power and the spar margin. **Restore pin** returns to the original design and flight conditions.

For example, the default survey UAV at 3.8 kg and 18 m/s estimates 64.6 W with NACA 2415 at the root and 2412 at the tip. Using 2409 and 2309 gives 60.3 W, leaving about 1.3 mm of radial clearance before skin or tolerances. Treat small differences in the ranking as candidates for further analysis.

## Keep the result

- Save the KCL file normally. Open it with Aircraft Designer to resume. The final comment stores the design and flight inputs. Changing the flight inputs updates this comment and the estimates without changing the shape. Each pane keeps its own pin, tabs and pending input. Panes showing the same file share committed geometry, including the choice of Skin or Structure.
- The controls only write to a blank file or an unchanged Aircraft Designer model. Editing the generated KCL by hand pauses live editing to protect your changes. Undo the manual edit to resume, or continue in Text Editor. Use **Export → Download KCL** to keep a separate copy before editing.
- **Skin** creates closed lofts using 64-segment airfoil sections. **Structure** replaces the wing skins with 2 mm rib blanks and spar envelopes. The solids overlap.
- **Export → Rib templates DXF** gives full-scale millimeter sections on the RIB_OUTLINE layer. SPAR_REFERENCE and LABEL are separate. The circles are reference geometry. Account for skin thickness, holes, joints, tooling and tolerances before cutting.

## How to read the estimates

The plugin uses 8,640 precomputed [NeuralFoil](https://github.com/peterdsharpe/NeuralFoil) samples for 32 closed-trailing-edge NACA profiles. Each profile has 10 Reynolds numbers from 30,000 to 2 million and angles from −8° to 18°. The generator uses the large model and Ncrit 9. There is no runtime Python or simulation service dependency.

The cruise estimate blends section coefficients across 12 spanwise strips at local Reynolds number and washout. It matches lift to weight using a cosine sweep correction, uniform downwash and span efficiency 0.82. The calculation rejects unsupported Reynolds numbers, missing lift matches and confidence below 0.70. The model confidence score does not quantify prediction error.

Body and tail edits affect geometry only. Enter their contributions to mass and equivalent drag area manually. The speed sweep samples 6 to 42 m/s in 1 m/s increments. It assumes steady flight in still air at constant drive efficiency. The spar check samples the root, rib planes and tip. Neither analysis establishes trim, stability, stall speed, strength or flight safety.

## Development

Run `npm run test:unit -- src/lib/aircraft` for the geometry, analysis, editor and plugin tests. To regenerate the polar table, run `uv run src/lib/aircraft/polars.py`.
