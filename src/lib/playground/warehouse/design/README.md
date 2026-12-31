# Warehouse 01 · Design basis

Use this single-story industrial hall to test equipment layouts in Zoo Play. **All dimensions are provisional. No slab, footing, rack, door or dock has a rated capacity in this model.** Real installations need a site survey, a process brief and review by qualified local professionals.

| Drawing | Use | Print scale at A1 landscape |
| --- | --- | --- |
| [A-101 · Floor plan and site access](floor-plan.svg) | Locate the office, station envelopes, portal pads, crossings, entrances and the truck court | 1:150 floor, 1:1000 site |
| [S-201 · Foundation and transverse section](foundation.svg) | Locate footings, inspect a column base and follow the load path through the roof frame | 1:250 plan, 1:20 base, 1:100 section |

Print at actual size with margins and scaling disabled. On the default A-101 sheet the 20 m bar should measure 133.3 mm. Resized layouts may use different scales. Always read the printed scale beside each view.

## Walk the floor

The starting grid covers **60 × 48 m (2,880 m²)**. The slab extends 450 mm past the grid on each side. Grid 1/A at the southwest corner is the origin at finished floor. X runs east, Y north and Z up. Coordinates below are in metres.

| Reservation | Southwest corners (X, Y) | Footprint per space | Total |
| --- | --- | --- | --- |
| Overseer’s office | (3, 28) | 8 × 11 m | 88 m² |
| M01–M03 · manufacturing | (13.5, 28), (25.5, 28), (37.5, 28) | 9 × 12 m | 324 m² |
| T01–T03 · DFM portal pads | (49, 36), (49, 32), (49, 28) | 8 × 4 m | 96 m² |
| A01–A02 · assembly | (1.5, 7), (13.5, 7) | 9 × 8 m | 144 m² |
| P01 · packaging | (26, 7) | 8 × 8 m | 64 m² |
| D01–D02 · receiving and shipping | (39, 3), (51, 3) | 6 × 12 m | 144 m² |

**DFM portals** occupy the northeast corner. Face east from the manufacturing row to see **T01 Portal 1**, **T02 Portal 2** and **T03 Portal 3** from left to right. All three are placeholders with no linked destination. Blue-gray floor tape outlines each pad in Design and Play. The IFC includes the tape as floor coverings. The portal frames appear only in Play.

To change a personal name in Play, stand on the marked pad and press **E**. Clear the name and save to restore the shared default. To change the shared defaults and A-101 legend, edit `portalLabels` in the building’s `main.kcl`, then follow the rebuild steps below. The names are listed in T01–T03 order. Renaming a portal keeps its ID and leaves it unlinked.

**Visitors** approach from the west past the parking, bike racks and benches. Follow the canopy to E1 at Y = 44, then turn south on the green lane to the office door at (3, 33.5). The KCL desk is at (7, 36). Glazing faces the production bays and central aisle. Check visibility from both seated and standing eye heights when machines arrive.

**Materials** enter D01 and move north to manufacturing, then south to assembly. P01 has a worktop, cartons, tape, a label printer, a scale and a short roller conveyor. Stage outbound orders at D02. The marked 4 m freight aisle meets the west 5 × 5 m drive-in opening G1. Check turning, lift height, overhead signs and pedestrian crossings with a loaded carrier before assigning equipment.

**Trucks** approach from the south via a 15 m ramp to the court 1.20 m below finished floor. Door IDs and receiving/shipping labels face both sides. The doors are shown closed. Vehicle movements, trailer restraint, leveler motion, drainage and edge protection need separate study. The southwest yard includes pallet returns. The wooded shoreline is illustrative.

## Change capacity

Set `manufacturingCount`, `assemblyCount` and `deliveryCount` in the project’s `main.kcl`. Each can be 1–8. The hall uses 12 m sections, with at least four. The north row reserves one section for the office and another for the three portal pads. The south row reserves one for packaging. The longer row controls width. With one dock, D01 handles both receiving and shipping. With more, D01 receives and D02 onward ship.

After saving, run `node scripts/warehouse.mjs rebuild "<project path>"` from the Zoo Play checkout. Reload in Play and use the matching `design/play-v<revision>/` drawings and IFC. The top-level design set stays at the initial issue. Recheck services, areas and egress at each capacity.

## Read the building model

The KCL member schedule defines the CAD solids and their lightweight game instances. In **BIM**, read the family, instance, dimensions and centre. In **Foundations**, compare `footing-9` at grid 3/B, centred at (24, 24, −1.80), with S-201. The local dimensions 2.40 × 2.40 × 0.60 m give 3.456 m³. Instance numbers follow schedule order, so record the grid and revision when comparing designs.

| System | Families to inspect | Default issue |
| --- | --- | --- |
| Substructure | `footing`, `pedestal`, `gradeBeam` | 18 pads, 18 pedestals and 14 perimeter beam segments |
| Floor | `slab`, `vaporBarrier`, `subbase` | 200 mm slab, 0.3 mm membrane and 250 mm granular layer |
| Primary frame | `basePlate`, `columnWeb`, `columnFlange`, `capPlate` | 18 built-up steel columns |
| Spanning frame | `trussBottom`, `trussTop`, `trussWeb`, `purlin` | 12 spans of 24 m, 12 diagonal panels per span, 33 purlin lines |
| Envelope | `roofSheet`, `roofLiner`, `clerestory`, `gutter` | 3% fall, glazing at 7.00–9.40 m, 10.40 m to underside of truss |
| Access | `exitFrame`, `overheadDoor`, `dockDoor`, `dockBumper` | Six personnel openings, one drive-in opening and two docks |
| Fit-out | `officeGlass`, `officeFrame`, `officeRoof`, `packTop`, `packFrame` | 3.50 m office roof and 3.60 × 1.20 m bench at 0.95 m |
| DFM reservations | `portalTape` | 12 strips of blue-gray tape, each 130 mm wide and 2 mm thick |

The starting `warehouse.ifc` is an IFC4 snapshot of 799 elements in 53 families. The IFC uses the game’s CAD tags and metres. Global IDs follow family and index. A reordered family can assign an existing ID to a different location. The volumes can overlap at joints. Do not sum them for procurement. The game adds furniture, signs, services, stock, landscaping and placed station projects separately. The scale display and Zookeeper’s workwear are illustrative.

## Preliminary code review

No location, process inventory or workforce has been specified. The following worked example uses the **2021 Seattle Building Code** solely to expose design decisions. It assumes one undivided Type IIB, Group F-1 story with sprinklers throughout. Neither occupancy nor construction type has been established. Confirm local adoption, amendments and fire authority requirements for an actual site.

| Question | Example result and open decision |
| --- | --- |
| How will clients use the hall? | Review fabrication, assembly, packaging, storage and hazardous material quantities separately. Low-hazard production, mixed uses or a hazardous process can change the classification. [SBC chapter 3, §§306–307, 311](https://www.seattle.gov/documents/Departments/SDCI/Codes/SeattleBuildingCode/2021SBCChapter3.pdf#page=4) |
| Is the footprint viable? | The inside wall faces enclose about 60.60 × 48.60 m = 2,945.16 m² (31,701 ft²), below the example 62,000 ft² F-1 / IIB / S1 table factor without frontage credit. Check actual code area, construction type, height and frontage. [SBC table 506.2](https://www.seattle.gov/documents/Departments/SDCI/Codes/SeattleBuildingCode/2021SBCChapter5.pdf#page=13) |
| What fire protection needs study? | The example exceeds the 12,000 ft² F-1 fire-area sprinkler threshold. Its area alone falls below the 50,000 ft² undivided-area smoke removal threshold. Check storage heights, exceptions, supply, risers, alarms, ventilation and hydraulic performance. [SBC §903.2.4](https://www.seattle.gov/documents/Departments/SDCI/Codes/SeattleBuildingCode/2021SBCChapter9.pdf#page=4) and [§910.2](https://www.seattle.gov/documents/Departments/SDCI/Codes/SeattleBuildingCode/2021SBCChapter9.pdf#page=49) |
| How many exits? | For a first screen, applying 100 gross ft² per person throughout gives 318 people rounded up, within the two-exit band for a story. Recalculate by actual function including office and storage. Six personnel openings are candidates. Exclude freight doors. [SBC tables 1004.5](https://www.seattle.gov/documents/Departments/SDCI/Codes/SeattleBuildingCode/2021SBCChapter10.pdf#page=4) and [1006.3.3](https://www.seattle.gov/documents/Departments/SDCI/Codes/SeattleBuildingCode/2021SBCChapter10.pdf#page=9) |
| Can people reach the exits? | From the empty M03 centre (42, 34), travelling north to Y = 44 and east to E3 gives 28 m to the grid. Trace remote occupied points once fitted out. Verify separation, common paths, travel, capacity, door hardware, emergency lighting and discharge. [SBC §1007](https://www.seattle.gov/documents/Departments/SDCI/Codes/SeattleBuildingCode/2021SBCChapter10.pdf#page=11) and [table 1017.2](https://www.seattle.gov/documents/Departments/SDCI/Codes/SeattleBuildingCode/2021SBCChapter10.pdf#page=41) |
| Is the signage complete? | The six green EXIT signs face inward above personnel openings. Bay IDs face the aisle, and the dock labels match the court. Verify exit visibility, directional signs at turns, tactile identification, illumination and sightlines past stock against local requirements. The painted paths and department signs alone cannot establish egress compliance. [SBC §1013](https://www.seattle.gov/documents/Departments/SDCI/Codes/SeattleBuildingCode/2021SBCChapter10.pdf#page=35) |

## Before assigning a machine

- **Site and structure.** Collect soil and groundwater data, local wind, seismic, snow and flood loads, frost depth and drainage criteria. Check settlement, lateral stability, connections, uplift and the dock retaining condition. Review the geotechnical scope under [SBC chapter 18](https://www.seattle.gov/documents/Departments/SDCI/Codes/SeattleBuildingCode/2021SBCChapter18.pdf#page=1).
- **Machine data.** Record the vendor model and revision, units, origin, orientation, shipping envelope, center of gravity, support reactions, dynamic forces, vibration limits and anchor pattern. Check slab joints and isolation needs. The 18 pads support columns. Every machine foundation needs its own assessment. [OSHA walking surfaces and loads](https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.22)
- **Operating space.** Include movement, part loading, guarding, operator positions, maintenance access and replacement paths. Coordinate power, isolation, compressed air, extraction, coolant, spill containment and heat rejection. See [OSHA machine guarding](https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.212) and [hazardous energy control](https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.147).
- **People and freight.** Check accessibility from site arrival through entries and work areas, including door maneuvering, changes of level, slopes and sanitary facilities. Confirm pedestrian separation, forklift swept paths, dockboard rating and trailer restraint. See the [U.S. Access Board route guide](https://www.access-board.gov/ada/guides/chapter-4-accessible-routes/), [OSHA exit routes](https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.36), [handling clearances](https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.176) and [dockboards](https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.26).
