# Warehouse 01 · Design basis

Use this single-story industrial hall to test equipment layouts in Zoo Play. **All dimensions are provisional. No slab, footing, rack, door or dock has a rated capacity in this model.** Real installations need a site survey, a process brief and review by qualified local professionals.

| Drawing | Use | Print scale at A1 landscape |
| --- | --- | --- |
| [A-101 · Floor plan and material flow](floor-plan.svg) | Locate bay edges, crossings, pedestrian openings and the truck court | 1:200 |
| [S-201 · Foundation and transverse section](foundation.svg) | Locate footings, inspect a column base and follow the load path through the roof frame | 1:300 plan, 1:20 base, 1:100 section |

Print at actual size with margins and scaling disabled. On A-101 the 20 m bar should measure 100 mm. These sheets document the initial layout. Recheck them after changes to the project.

## Walk the floor

Origin 1/A is the southwest grid intersection at finished floor. In KCL, X runs east, Y north and Z up in metres. The grid covers **5,760 m²**. The slab extends 450 mm past the grid on every side. The KCL station sits at (50, 13).

| Reservation | Southwest corners (X, Y) | Footprint per bay | Total |
| --- | --- | --- | --- |
| M01–M06 · machining | X = 5, 17, 29, 53, 65, 77 at Y = 34 | 10 × 15 m | 900 m² |
| A01–A03 · assembly | X = 5, 17, 29 at Y = 8 | 10 × 8 m | 240 m² |
| D01–D03 · staging | X = 63, 75, 87 at Y = 4 | 6 × 12 m | 216 m² |

1. Approach the west drive-in opening G1 at Y = 21. The 6 m aisle narrows to a 5 m opening with a nominal height of 5 m. Test the largest crate **with** its carrier, including turns, mast and rigging.
2. Follow the aisle east to the 5 m cross aisle centered at X = 42. The center column line at Y = 30 leaves this crossing open. Test access to M03 and M04 on opposite sides. Check signs, lights and services below the 10.40 m truss underside.
3. Return to assembly, then follow the pedestrian detour at X = 56 to Y = 27. Model turning conflicts at each striped crossing before introducing vehicle traffic. D03 directly borders the east walking path, so stock overhang would encroach.
4. Use D02 as the empty receiving lane between two stocked lanes. The doors are closed. The court surface is 1.20 m below finished floor. Vehicle approach, trailer restraints, leveler motion, edge protection, lighting and drainage remain open studies.

## Read the building model

The project's `main.kcl` defines the structural member schedule. Play groups the converted solids by family and material. Use **BIM** to see the family, one-based instance number and local dimensions. For example, **Foundations** shows `footing-14` at grid 5/B, centered at (48, 30, −1.80). The index follows the schedule order and can change after a revision. For cross-revision coordination, record the grid, family and source revision together.

| System | Families to inspect | Initial schedule |
| --- | --- | --- |
| Substructure | `footing`, `pedestal`, `gradeBeam` | 27 pads, 27 pedestals and 20 perimeter beam segments |
| Ground floor | `slab`, `vaporBarrier`, `subbase` | 200 mm slab, 0.3 mm membrane and 250 mm granular layer |
| Primary frame | `basePlate`, `columnWeb`, `columnFlange`, `capPlate` | 27 built-up steel columns at the grid intersections |
| Spanning frame | `trussBottom`, `trussTop`, `trussWeb`, `purlin` | 18 spans of 30 m, 12 diagonal panels per span, 41 purlin lines |
| Envelope | `roofSheet`, `roofLiner`, `clerestory`, `gutter` | 3% fall to north and south, glazing band at 7.00–9.40 m |
| Access | `exitFrame`, `overheadDoor`, `dockDoor`, `dockBumper` | Six pedestrian openings, one drive-in opening and three dock positions |

The installed project's `design/warehouse.ifc` is an IFC4 snapshot of the initial KCL structure. Its 972 elements in 42 families use the same axes, metres and tags as the CAD schedule. Select `footing-14` in an IFC viewer to compare its material, local X/Y/Z dimensions and gross volume (3.456 m³) with the section. Each IFC GlobalId follows the family name and instance index, so moving an element preserves its identity while reordering a family can reassign it.

The model represents design volumes. The subbase and membrane stop at the concrete supports. Other interfaces such as truss joints can overlap. Do not sum the solids for procurement. Play adds floor graphics, signs, services, props and placed station projects separately. A clearance review must include those objects too.

To share a revised building, rebuild the Play schedule from the saved KCL, then export the current schedule to a new IFC file. From the repository root, substitute the local project path and a new output path.

```sh
node scripts/warehouse.mjs rebuild "<project path>"
node scripts/warehouse.mjs ifc "<project path>" "<new output path>.ifc"
```

## Preliminary code review

No location, process inventory or workforce has been specified. The following worked example uses the **2021 Seattle Building Code** solely to expose design decisions. It assumes one undivided Type IIB, Group F-1 story with sprinklers throughout. Neither occupancy nor construction type has been established. Confirm local adoption, amendments and fire authority requirements for an actual site.

| Question | Example result and open decision |
| --- | --- |
| How will clients use the hall? | Review fabrication, assembly, packaging, storage and hazardous material quantities separately. Low-hazard production, mixed uses or a hazardous process can change the classification. [SBC chapter 3, §§306–307, 311](https://www.seattle.gov/documents/Departments/SDCI/Codes/SeattleBuildingCode/2021SBCChapter3.pdf#page=4) |
| Is the footprint viable? | **Flag for review.** The inside wall faces enclose approximately 96.60 × 60.60 m = 5,853.96 m² (63,012 ft²). That exceeds the example F-1 / IIB / S1 table factor of 62,000 ft² by about 1,012 ft². Check actual code area, frontage eligibility, allowable height and construction type before fixing the footprint. No frontage credit assumed. [SBC table 506.2 and §506.3](https://www.seattle.gov/documents/Departments/SDCI/Codes/SeattleBuildingCode/2021SBCChapter5.pdf#page=13) |
| How much fire protection? | The example exceeds both the 12,000 ft² F-1 fire-area sprinkler threshold and the 50,000 ft² undivided-area smoke removal threshold. Check the smoke control exceptions against the selected sprinkler system. Reserve space for supply, risers, alarms and vents or mechanical removal. The visible pipes do not establish coverage or hydraulic performance. [SBC §903.2.4](https://www.seattle.gov/documents/Departments/SDCI/Codes/SeattleBuildingCode/2021SBCChapter9.pdf#page=4) and [§910.2](https://www.seattle.gov/documents/Departments/SDCI/Codes/SeattleBuildingCode/2021SBCChapter9.pdf#page=49) |
| How many people and exits? | Applying the industrial factor of 100 gross ft² per person to the entire inside-face estimate gives **631 people** rounded up. This falls in the three-exit band. Recalculate by actual space function. Six pedestrian openings are candidates. Exclude dock and drive-in doors from this count. [SBC table 1004.5](https://www.seattle.gov/documents/Departments/SDCI/Codes/SeattleBuildingCode/2021SBCChapter10.pdf#page=4) and [table 1006.3.3](https://www.seattle.gov/documents/Departments/SDCI/Codes/SeattleBuildingCode/2021SBCChapter10.pdf#page=9) |
| Can people reach them? | The interior diagonal is about 114 m. E1 to E3 spans roughly 96 m, exceeding even half the diagonal. From the empty M05 center (70, 41.5), travel north to Y = 54 and east to the E3 grid line measures 38.5 m. The baseline F-1 table distance with sprinklers is 250 ft (76.2 m). This single sample cannot establish compliance. Trace actual paths from remote occupied points after fit-out. Check independent routes, common paths, doors, clear widths, hardware, capacity, emergency lighting and discharge to a public way. [SBC §1007](https://www.seattle.gov/documents/Departments/SDCI/Codes/SeattleBuildingCode/2021SBCChapter10.pdf#page=11) and [table 1017.2](https://www.seattle.gov/documents/Departments/SDCI/Codes/SeattleBuildingCode/2021SBCChapter10.pdf#page=41) |

## Before assigning a machine

- **Site and structure.** Collect soil and groundwater data, local wind, seismic, snow and flood loads, frost depth and drainage criteria. Check settlement, lateral stability, connections, uplift and the dock retaining condition. Review the geotechnical scope under [SBC chapter 18](https://www.seattle.gov/documents/Departments/SDCI/Codes/SeattleBuildingCode/2021SBCChapter18.pdf#page=1).
- **Machine data.** Record the vendor model and revision, units, origin, orientation, shipping envelope, center of gravity, support reactions, dynamic forces, vibration limits and anchor pattern. Check slab joints and isolation needs. The 27 pads support columns. Every machine foundation needs its own assessment. [OSHA walking surfaces and loads](https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.22)
- **Operating space.** Include movement, part loading, guarding, operator positions, maintenance access and replacement paths. Coordinate power, isolation, compressed air, extraction, coolant, spill containment and heat rejection. See [OSHA machine guarding](https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.212) and [hazardous energy control](https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.147).
- **People and freight.** Check accessibility from site arrival through entries and work areas, including door maneuvering, changes of level, slopes and sanitary facilities. Confirm pedestrian separation, forklift swept paths, dockboard rating and trailer restraint. See the [U.S. Access Board route guide](https://www.access-board.gov/ada/guides/chapter-4-accessible-routes/), [OSHA exit routes](https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.36), [handling clearances](https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.176) and [dockboards](https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.26).
