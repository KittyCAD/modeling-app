# OpenCascade KCL executor

In the project shell, choose **Settings → Modeling → KCL engine → OpenCascade** and open a KCL document in Modeling. Orbit, pan and zoom use the Modeling camera and its configured mouse controls. Click a face or edge to select it. Shift-click adds to the selection and Escape clears it. For a finished sketch, click a curve to select its segment or click inside a closed contour to select the region. With automatic rendering off, use the Render code command to evaluate edits. Both engines use the same Modeling toolbar, status bar, gizmo and camera controls. OpenCascade always uses the local renderer. The toolbar includes tools whose commands OpenCascade cannot execute yet.

OpenCascade runs locally in WebAssembly. ZDS evaluates the KCL and resolves imports from its project snapshot. The OpenCascade transport receives the resulting modeling commands, builds wires from lines, arcs and circles, and supports basic extrusion, revolution, loft and sweep. Solid operations use closed profiles. Surface operations use uncapped wires and export double-sided faces. A surface extrusion of separate sketch strokes keeps all sheets in one body with independently selectable faces and edges. A KCL import can load a single STEP file containing solids with the default Z-up coordinates and unsplit B-rep faces. Its assembly roots stay together for selection, appearance and transforms. The plugin exports one GLB mesh per solid with an indexed primitive for each cap or wall. The export converts Z-up millimeters to Y-up meters. Each primitive references a face in the Zoo B-rep extension, with the same UUID returned to the KCL evaluator. Faces share oriented edges through their boundary loops. An edge pick resolves to its two adjacent face UUIDs, and the viewport highlights the corresponding edge. A circular extrusion exports two closed rims. Each native body, its faces and its edges stay alive across commands. `union`, `subtract` and `intersect` consume their input solids. Disconnected output solids get individual body IDs and GLB meshes. The bench reports the sum of visible solid volumes, so overlapping independent bodies each contribute their full volume. Constant-radius fillets, chamfers and open shells can modify a solid in sequence. `deleteFace` keeps the surviving faces as a double-sided surface with selectable open boundaries.

Use `sketch(on = faceOf(box, face = END))` to sketch on a planar face. The sketch origin is the projection of the world origin onto the face. The camera centers on the face’s center of mass. Extrusion walls use the source sketch normal for local Y. The sketch normal points out of the solid.

A positive face extrusion adds material to the parent solid. A negative extrusion cuts into it. Use `method = NEW` for a separate body. A sketch on `planeOf(box, face = END)` also creates a separate body because the plane has no parent. Curved faces cannot host planar sketches.

Legacy sketches support absolute and relative lines, three-point arcs, tangent arcs, cubic Bézier curves and circular involutes. Each involute uses one selectable cubic spline edge. Pattern copies that continue the endpoint of an open path join the same sketch, so a patterned tooth can close into one gear profile. Detached copies stay independent. Legacy `subtract2d` projects a tool on a parallel plane into the target sketch. A cutter can cross the outline or overlap other cutters. Each remaining region is selectable. A solid extrusion keeps disconnected regions under one body ID with independent cap and wall picks. A tangent arc follows the previous line or arc, or starts along the sketch X axis for the first stroke. Each relative line starts at the current pen position. `close()` adds a selectable line back to the profile start only when the endpoints differ. Closing a circle or a profile that already returned to its start leaves its edges unchanged. When the closing line retraces the previous line, the overlapping portion contributes no area. The original strokes remain selectable.

For solid or surface extrusion and revolution, `symmetric = true` centers the total length or angle on the sketch. A 10 mm symmetric extrusion spans −5 to +5 mm. With `length = 10mm` and `bidirectionalLength = 3mm`, the same sketch spans −3 to +10 mm. Revolutions use `bidirectionalAngle` in the same way. A negative primary extent reverses the direction. A negative opposite extent moves the start toward the primary end. Coincident endpoints are rejected.

Use `extrude(to = …)` with a point, axis, plane, body edge or face. For a plane, edge or face, the closest point to the profile’s bounding box center determines the signed distance along the sketch normal. The extrusion ends with a flat cap even when the reference is curved.

Twisted extrusions rotate sections around `twistCenter` in sketch coordinates and move them along the sketch normal. The quadratic loft follows Zoo’s section count, with the angle step clamped to 4–90 degrees. A twist is limited to 4,096 sections.

A revolution can use a straight sketch segment or body edge as its axis. The edge direction determines the sign of the turn. A loft with `vDegree = 1` joins consecutive sections with ruled faces. Higher degrees use OCCT interpolation with the requested maximum degree. With `bezApproximateRational = true`, loft sections approximate circular arcs with cubic splines.

Helical sweeps use a cylindrical guide defined by an axis, a straight edge or the widest cylindrical wall of a body. The profile must have a single boundary. The GLB stores nonperiodic B-spline edges with their native control points, knots and weights so the viewport can follow each turn when picking. Standalone helix guides are not rendered.

A planar sweep joins consecutive strokes in the supplied order when their endpoints coincide within 0.0001 mm. It uses the path’s initial tangent for `orientProfilePerpendicular`. The `translateProfileToPath` flag moves the section by the path’s start vector. Legacy planar sweeps align the section in the trajectory frame. OCCT sweeps keep the faces generated by each path segment, including the selectable joints between sections.

Use `mirror2d` to reflect a sketch across a line in sketch coordinates. A profile touching the axis at an endpoint joins its reflected half. A detached profile creates a separate sketch.

Modeling reads GD&T labels from the KCL artifact graph. The local renderer anchors them to exported geometry. Distance annotations use native bounding boxes to calculate their default setback.

Use `appearance` to set the GLB material color, opacity, roughness and metalness. An explicit `backfaceColor` overrides the viewport default for that material. Clones inherit the current material and can be recolored independently.

Translations, rotations and uniform scales update the native shape. Local transforms follow the accumulated object frame. Global transforms use the world axes.

Independent axis scaling supports these native shapes.

- Planar bodies with straight edges.
- Extrusions with circular or elliptical rims, including cylindrical through-bores cut by subtraction. A single outline can also mix lines and circular arcs. The resulting elliptical arcs retain their endpoints and selectable side edges.
- Revolved rings and chamfered cylinders, provided the rims remain circular and coaxial.
- Complete spheres. Scaling produces an exact rational B-spline ellipsoid that supports further scaling and boolean cuts.
- Closed lofts with one untrimmed spline wall and two planar ends. Scaling moves the control points and rebuilds the ends on the shared rims.

The renderer picks native ellipses using a sampled spline.

`edgeId` and `faceId` use zero-based indices within the selected body’s exported topology. The order can change after an edit and can differ from the Zoo engine.

`mirror3d` reflects a body across a plane or a line. `flipSurface` reverses its orientation without moving its edges.

`clone`, linear patterns, circular patterns and `patternTransform` create independent bodies. Each instance gets its own selectable faces and edges and can participate in further modeling operations. Full-circle patterns omit the repeated endpoint. Partial arcs include it. Sketch patterns use the axes of the sketch plane.

For an asymmetric chamfer, use `edges = [{ sideFaces = [wall, top] }]` to apply `length` on the wall and `secondLength` on the top. Reversing the faces reverses the setbacks. Specify `angle` instead of `secondLength` to set the second setback to `length * tan(angle)`. The angle must be strictly between 0° and 90°. Legacy edge IDs use the face order recorded in the body topology.

OpenCascade tracks surviving faces and edges through operation history and gives new shell surfaces their own pick IDs. If the native shell operation fails on a straight extrusion with a single boundary and one open cap, OpenCascade can cut pockets from a planar inset. The inset rounds concave corners and leaves the requested thickness under each pocket. Replacing the body or closing the session releases its native handles. Drafts, target-based extents and Drawings require further backend support.

`edgeId` with `closestTo` measures the distance to each selectable native edge on the requested body. The result uses the same UUID as the GLB edge pick. Next and previous adjacent edges follow the direction of the tagged sketch segment on an extrusion wall. After a cut, queries follow the surviving boundary loop on the requested face. Opposite edges lie two steps apart on a four-edge loop. A complete cylindrical wall pairs its two circular rims and has no selectable seam.

KCL 1.0 uses Zoo’s V0 region tag order. For example, a rectangle drawn in sequence maps its second tag to the closing wall and its third tag to the second wall. Later KCL versions keep each tag on the wall generated by its source segment. The region mapping changes which face a tag names. The exported geometry and pick IDs still follow the native shape.

In-plane transforms move sketch curves within their support plane. Query points use the original sketch axes. An open stroke can identify a region at its junction with the boundary without creating an extrusion wall.

Visible finished sketches export their OpenCascade wire geometry in the GLB B-rep extension. Zoo’s sketch metadata associates each edge with its KCL segment and each valid closed loop with a region on the sketch plane. The local renderer draws open polylines, closed polygons and circles. Nested contours in the same sketch form distinct pickable regions. With two concentric circles, clicking between the circles selects the ring and clicking inside the smaller circle selects the disk. This works when the program ends at the sketch block. OpenCascade splits the sketch plane at intersections, so overlapping circles have three separately selectable regions. A query point must lie strictly inside one region. If the supplied segments match more than one region, use a point to disambiguate them. Direction and intersection index do not yet resolve ambiguous selections.

Legacy `subtract2d` uses the outer boundary of each tool as a hole. Tools must be coplanar, separate and fully inside the target. Only the material left around the holes is selectable as a region.

Solid extrusions, revolutions and planar sweeps use the selected planar face with all its inner loops. For example, extruding the ring leaves a through hole and selectable inner rims. Solid lofts require the same number of holes in each section. Each inner loop lofts to the corresponding loop in the next section, and the resulting solid cuts the bore. Surface operations require profiles without holes.

## Trying a local Zookeeper preview

Use the matching `codex/occt-zookeeper` branch of text-to-cad with client commands enabled. Select OpenCascade before starting a turn in the project shell. To test a dedicated service without the Zoo modeling startup probe, set `ZOOKEEPER_REQUIRE_CLIENT_MODELING=true`.

> Make a 20 × 20 × 10 mm box with a centered 3 mm radius through-hole. Use execute_project to check the volume and review top and isometric snapshots. If the volume exceeds 3,600 mm³, increase the radius to 4 mm and check again.

Expect volumes of 3,717.257 and 3,497.345 mm³. Look for `kcl.execute` and `kcl.snapshot` requests on the Zookeeper WebSocket. Snapshots include execution and can replace a separate execution request. The service also checks changed files before delivery. Switching engines cancels outstanding requests. Start a fresh turn after switching.

The conversation runs remotely. Each worker reads only the submitted KCL sources, uses Studio settings, and leaves the viewport alone. The entrypoint is limited to 48 KiB and the command arguments to 64 KiB. The worker has 90 seconds to load and 30 seconds to evaluate. Snapshots need WebGL in a worker and support up to four views. Unsupported imports and tools report errors. Standard mixed deployments still probe Zoo at service startup.

## Corpus bench

Build the usual ZDS KCL WASM package and point the integration test at a checkout of [kcl-corpus](https://github.com/KittyCAD/kcl-corpus).

```sh
KCL_CORPUS=/path/to/kcl-corpus npm run test:integration -- src/lib/openCascade/corpus.spec.ts
```

The bench opens the corpus box and cylinder through the editor service. It parses the exported GLB, resolves face and edge UUIDs against the KCL artifact graph, checks the twelve box edges, both circular rims, the profile, height and triangle orientation, and repeats the checks after an unsaved edit changes the height to one inch. It also runs the sketch blocks without extrusion and checks the area of the selectable square and disk. The box tests apply a fillet, chamfer and shell separately and in sequence, then check volume, face picks and the two faces bordering each edge. The boolean tests run a 6 mm diameter cylinder through both caps of the 10 mm box. They check the cylindrical walls and rims, as well as picking when subtraction leaves four separate solids. The bench also revolves the corpus cone and sphere and checks the inch-based washer against its annular volume and four rims. Tests for intersecting circles and lines check region picking and extrusion. Inline KCL examples cover solid and surface operations, including an open line extruded into a sheet. The dodecahedron exercises cloning, rotation, independent axis scaling and eleven intersections. Other tests check a tagged chamfer on a clone, separate materials, pattern placement and selection. The fixtures were verified at corpus revision `b5bb9f0`.

### Compare solid exports with Zoo

Run `uv run scripts/compare_occt.py pairs.jsonl > geometry.csv`. Each line names two trusted glTF or GLB exports relative to the input file, plus each engine's native volume in cubic millimeters. Include the project path and baseline ID for traceability. Use the same fields on every line.

```json
{"path":"corpus/modeling-app-samples/box/main.kcl","baseline":"2026-05-29-zoo-cli-0.2.172","zoo":"zoo/box.gltf","occt":"occt/box.glb","zoo_mm3":1000,"occt_mm3":1000}
```

Pair only projects whose KCL files and project.toml match the Zoo manifest's source tree hash. Check the glTF checksum against the manifest before comparing. The script reads local exports and assumes the inputs have already passed these checks.

The comparison keeps world placement and converts glTF meters to millimeters. It samples 16,384 points by triangle area on each surface and measures each point against the other mesh. A high `zoo_unmatched` fraction suggests missing geometry. A high `occt_unmatched` fraction suggests extra geometry. A match requires at most 1% unmatched in each direction, area and volume within 1% of Zoo, and all six bounds within the distance tolerance. That tolerance is the larger of 0.1 mm and 0.1% of the Zoo bounding box diagonal. The command exits with status 1 if any pair differs.

Small details can escape sampling, and tessellation can cause differences on curved surfaces. Inspect flagged pairs before assigning a modeling bug. Run the synthetic checks with `uv run --with numpy --with trimesh --with libigl python scripts/test_compare_occt.py`.
