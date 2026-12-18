use super::*;

#[tokio::test]
#[ignore = "requires a local Engine with boundary edge queries"]
async fn local_engine_resolves_and_replays_an_open_surface_boundary() {
    let ctx = connect_probe_engine(false).await;
    let fixture = r#"@settings(kclVersion = 3.0, defaultLengthUnit = mm, experimentalFeatures = allow)

profile = sketch(on = XY) {
  line1 = line(start = [var 0mm, var 0mm], end = [var 20mm, var 0mm])
}
sheet = extrude(profile.line1, length = 12mm, bodyType = SURFACE)
surface = wallsOf(sheet, from = regionIndex(0))
allBoundaries = edgesOf(boundaryOf = surface, expectCount = 4)
outside = edgesOf(boundaryOf = surface, boundaryLoop = OUTER, expectCount = 4)
inside = edgesOf(boundaryOf = surface, boundaryLoop = INNER, expectCount = 0)
picked = edgesOf(boundaryOf = surface, boundaryLoop = OUTER, index = 0, expectCandidateCount = 4, expectCount = 1)
"#;
    let mut expected_ends = None;
    for _ in 0..2 {
        let (outcome, _) = execute(&ctx, fixture).await;
        let memory = &outcome.test_program_memory;
        let body = memory["sheet"].as_solid().unwrap();
        let edges: Vec<_> = memory["allBoundaries"]
            .as_slice()
            .unwrap()
            .iter()
            .map(|edge| match edge {
                KclValue::Uuid { value, .. } => *value,
                _ => panic!("expected an edge ID"),
            })
            .collect();
        assert!(
            memory["outside"]
                .as_slice()
                .unwrap()
                .iter()
                .zip(&edges)
                .all(|(edge, expected)| matches!(edge, KclValue::Uuid { value, .. } if value == expected))
        );
        assert!(memory["inside"].as_slice().unwrap().is_empty());
        assert_eq!(edges.iter().collect::<HashSet<_>>().len(), 4);
        assert!(matches!(
            memory["picked"].clone().into_array().as_slice(),
            [KclValue::Uuid { value, .. }] if *value == edges[0]
        ));
        let mut selected_ends = None;
        for (index, edge) in edges.into_iter().enumerate() {
            let OkModelingCmdResponse::EntityGetParentId(owner) =
                send(&ctx, mcmd::EntityGetParentId::builder().entity_id(edge).build().into())
                    .await
                    .unwrap()
            else {
                panic!("expected an edge owner");
            };
            assert_eq!(owner.entity_id, body.id);
            let OkModelingCmdResponse::CurveGetEndPoints(points) =
                send(&ctx, mcmd::CurveGetEndPoints::builder().curve_id(edge).build().into())
                    .await
                    .unwrap()
            else {
                panic!("expected edge endpoints");
            };
            let mut ends = [points.start, points.end].map(|point| [point.x.0, point.y.0, point.z.0]);
            ends.sort_by(|a, b| a[0].total_cmp(&b[0]).then_with(|| a[2].total_cmp(&b[2])));
            assert!(ends.iter().all(|point| point[1].abs() < 1e-6));
            if index == 0 {
                selected_ends = Some(ends);
            }
        }
        if let Some(expected) = expected_ends {
            assert_eq!(selected_ends, Some(expected));
        }
        expected_ends = selected_ends;
    }
    ctx.engine.close().await;
}

#[tokio::test]
#[ignore = "requires a local Engine with boundary and subtraction reports"]
async fn local_engine_filters_loops_of_a_face() {
    let ctx = connect_probe_engine(false).await;
    let base = include_str!("two_cut.kcl").split_once("toolSketch").unwrap().0.replace(
        "defaultLengthUnit = mm)",
        "defaultLengthUnit = mm, experimentalFeatures = allow)",
    );
    let program = format!(
        "{base}\n{}",
        r#"
holeSketch = sketch(on = XY) {
  circle1 = circle(start = [var 5mm, var 5mm], center = [var 4mm, var 5mm])
  circle2 = circle(start = [var 22mm, var 10mm], center = [var 20mm, var 10mm])
}
firstHole = region(segments = [holeSketch.circle1])
secondHole = region(segments = [holeSketch.circle2])
firstTool = extrude(firstHole, length = 20mm) |> translate(z = -5mm)
secondTool = extrude(secondHole, length = 20mm) |> translate(z = -5mm)
plate = subtract([base], tools = [firstTool, secondTool])
top = capsOf(plate, from = extrudeIndex(0), side = END)
outer = edgesOf(plate, sideFaces = [top, wallsOf(plate, from = baseRegion)], expectCount = 4)
firstRim = edgesOf(plate, sideFaces = [top, wallsOf(plate, from = firstHole)])
secondRim = edgesOf(plate, sideFaces = [top, wallsOf(plate, from = secondHole)])
boundary = edgesOf(boundaryOf = top)
outside = edgesOf(boundaryOf = top, boundaryLoop = OUTER, expectCandidateCount = 4)
holes = edgesOf(boundaryOf = top, boundaryLoop = INNER)
indexedHole = edgesOf(boundaryOf = top, boundaryLoop = INNER, index = 0, expectCount = 1)
"#,
    );
    let (outcome, _) = execute(&ctx, &program).await;
    let edge_ids = |name: &str| -> HashSet<_> {
        outcome.test_program_memory[name]
            .clone()
            .into_array()
            .into_iter()
            .map(|value| match value {
                KclValue::Uuid { value, .. } => value,
                _ => panic!("expected an edge ID"),
            })
            .collect()
    };
    let mut inner = edge_ids("firstRim");
    let second = edge_ids("secondRim");
    assert!(!inner.is_empty() && !second.is_empty());
    assert!(inner.is_disjoint(&second));
    inner.extend(second);
    let mut expected = edge_ids("outer");
    assert!(inner.is_disjoint(&expected));
    assert_eq!(edge_ids("outside"), expected);
    assert_eq!(edge_ids("holes"), inner);
    assert!(edge_ids("indexedHole").is_subset(&inner));
    expected.extend(inner);
    assert_eq!(edge_ids("boundary"), expected);
    ctx.engine.close().await;
}

#[tokio::test]
#[ignore = "requires a local Engine with surface join change reports"]
async fn local_engine_surface_join_preserves_faces_and_replays_the_seam() {
    const FIXTURE: &str = include_str!("joined_sheets.kcl");

    for height in [10, 13] {
        let program = FIXTURE.replace("height = 10mm", &format!("height = {height}mm"));
        let ctx = connect_probe_engine(false).await;
        let (outcome, _) = tokio::time::timeout(Duration::from_secs(30), execute(&ctx, &program))
            .await
            .expect("timed out checking Surface Join");
        let memory = &outcome.test_program_memory;
        let joined_id = memory["stitched"].as_solid().unwrap().id;
        let near = |a: f64, b: f64| (a - b).abs() < 1e-6;

        for (name, original, coordinates) in [
            ("front", "originalFront", (10.0, 0.0)),
            ("side", "originalSide", (0.0, 7.5)),
        ] {
            let [KclValue::Face { value: face }] = memory[name].as_slice().unwrap() else {
                panic!("expected one joined face");
            };
            let [KclValue::Face { value: source }] = memory[original].as_slice().unwrap() else {
                panic!("expected one input face");
            };
            assert_ne!(source.parent_solid.solid_id, joined_id);
            assert_eq!(face.parent_solid.solid_id, joined_id);
            assert_eq!(face.id, source.id);
            let expected_x = if name == "front" {
                [1.0, 0.0, 0.0]
            } else {
                [0.0, 1.0, 0.0]
            };
            assert_eq!([source.x_axis.x, source.x_axis.y, source.x_axis.z], expected_x);
            assert_eq!(face.x_axis, source.x_axis);
            assert_eq!(face.y_axis, source.y_axis);
            let OkModelingCmdResponse::FaceGetCenter(center) =
                send(&ctx, mcmd::FaceGetCenter::builder().object_id(face.id).build().into())
                    .await
                    .unwrap()
            else {
                panic!("expected a face center");
            };
            assert!(near(center.pos.x.0, coordinates.0) && near(center.pos.y.0, coordinates.1));
            assert!(near(center.pos.z.0, f64::from(height) / 2.0));
        }

        let [KclValue::Uuid { value: seam, .. }] = memory["seam"].as_slice().unwrap() else {
            panic!("expected exactly one seam");
        };
        let OkModelingCmdResponse::CurveGetEndPoints(ends) =
            send(&ctx, mcmd::CurveGetEndPoints::builder().curve_id(*seam).build().into())
                .await
                .unwrap()
        else {
            panic!("expected seam endpoints");
        };
        assert!(
            [ends.start, ends.end]
                .iter()
                .all(|p| near(p.x.0, 0.0) && near(p.y.0, 0.0))
        );
        assert!(near(ends.start.z.0.min(ends.end.z.0), 0.0));
        assert!(near(ends.start.z.0.max(ends.end.z.0), f64::from(height)));
        ctx.engine.close().await;
    }
}
