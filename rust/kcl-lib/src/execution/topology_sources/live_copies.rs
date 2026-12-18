use super::*;
use crate::execution::FaceQuerySource;
use crate::execution::SketchFaceReference;

#[tokio::test]
#[ignore = "requires a local Engine with clone and pattern change reports"]
async fn local_engine_resolves_source_wall_on_exact_copy_and_pattern_occurrence() {
    let (fixture, _) = include_str!("two_cut.kcl").split_once("toolSketch").unwrap();
    let fixture = fixture
        .replace(
            "defaultLengthUnit = mm)",
            "defaultLengthUnit = mm, experimentalFeatures = allow)",
        )
        .replace("baseSketch.side3])", "baseSketch.side3], tag = $baseRegionSource)");
    let code = format!(
        "{fixture}
copy = clone(base)[0]
copies = patternLinear3d(base, instances = 3, distance = 50mm, axis = X)
last = copies[2]
sourceFront = wallsOf(base, from = base.tags.baseRegionSource, segment = baseSketch.side0)
copyFront = wallsOf(copy, from = copy.tags.baseRegionSource, segment = baseSketch.side0)
lastFront = wallsOf(last, from = last.tags.baseRegionSource, segment = baseSketch.side0)
"
    );
    let program = crate::Program::parse_no_errs(&code).unwrap();
    let ctx = connect_local_engine(None).await;
    let (outcome, _) = execute(&ctx, &code).await;
    let memory = &outcome.test_program_memory;
    let mut owners = HashSet::new();
    let mut picked = HashSet::new();
    for (body, face, x) in [
        ("base", "sourceFront", 20.0),
        ("copy", "copyFront", 20.0),
        ("last", "lastFront", 120.0),
    ] {
        let owner = memory[body].as_solid().unwrap().id;
        let [KclValue::Face { value }] = memory[face].as_slice().unwrap() else {
            panic!("expected one front wall on {body}");
        };
        assert!(owners.insert(owner));
        assert!(picked.insert(value.id));
        assert_eq!(value.parent_solid.solid_id, owner);

        let mut expected = Vec::new();
        for index in 0..6 {
            let OkModelingCmdResponse::Solid3dGetFaceUuid(face) = send(
                &ctx,
                mcmd::Solid3dGetFaceUuid::builder()
                    .object_id(owner)
                    .face_index(index)
                    .build()
                    .into(),
            )
            .await
            .unwrap() else {
                panic!("expected indexed face on {body}");
            };
            let OkModelingCmdResponse::FaceGetCenter(center) = send(
                &ctx,
                mcmd::FaceGetCenter::builder().object_id(face.face_id).build().into(),
            )
            .await
            .unwrap() else {
                panic!("expected center of face on {body}");
            };
            if (center.pos.x.0 - x).abs() < 1e-6 && center.pos.y.0.abs() < 1e-6 {
                expected.push(face.face_id);
            }
        }
        assert_eq!(expected, [value.id], "incorrect front wall on {body}");

        let (binding, index) = if body == "last" {
            ("copies", Some(2))
        } else {
            (body, None)
        };
        let references = ctx
            .cached_fillet_face_queries(&program, binding, index, owner, &expected)
            .await
            .unwrap();
        assert!(matches!(
            references.as_slice(),
            [Some((SketchFaceReference::WallQuery {
                from: FaceQuerySource::ScopedTag(tag), segment: Some((sketch, segment)),
            }, matches))]
                if tag == "baseRegionSource" && sketch == "baseSketch" && segment == "side0"
                    && matches == &expected
        ));
    }
    ctx.engine.close().await;
}

#[tokio::test]
#[ignore = "requires local Engine with copy and multi-tool subtraction reports"]
async fn local_engine_captured_tag_keeps_its_bore_after_patterned_cutters_are_consumed() {
    let ctx = connect_local_engine(None).await;
    let fixture = include_str!("patterned_cutters.kcl");
    for (pattern, index, bore_count, picked_slot) in [
        ("row", 2, 5, (2, 0)),
        (
            "patternLinear3d(row, axis = Y, instances = 3, distance = 22mm)",
            7,
            15,
            (2, 1),
        ),
    ] {
        let code = format!(
            "{fixture}
cutters = {pattern}
pickedBore = cutters[{index}].tags.holeRegion
plate = subtract([base], tools = cutters)[0]
allWalls = wallsOf(plate, from = holeRegion, segment = hole.circle1)
pickedWalls = wallsOf(plate, from = pickedBore, segment = hole.circle1)
plateTagWalls = wallsOf(plate, from = plate.tags.holeRegion, segment = hole.circle1)
lateWalls = wallsOf(plate, from = cutters[{index}].tags.holeRegion, segment = hole.circle1)
"
        );
        let program = crate::Program::parse_no_errs(&code).unwrap();
        let (outcome, _) = execute(&ctx, &code).await;
        let memory = &outcome.test_program_memory;
        let owner = memory["plate"].as_solid().unwrap().id;
        let mut all_bores = HashSet::new();
        let mut expected_picked = HashSet::new();
        for wall in memory["allWalls"].as_slice().unwrap() {
            let KclValue::Face { value } = wall else {
                panic!("expected a bore wall");
            };
            assert_eq!(value.parent_solid.solid_id, owner);
            let OkModelingCmdResponse::FaceGetCenter(center) =
                send(&ctx, mcmd::FaceGetCenter::builder().object_id(value.id).build().into())
                    .await
                    .unwrap()
            else {
                panic!("expected a bore face center");
            };
            let slot = (
                ((center.pos.x.0 - 10.0) / 20.0).round() as i32,
                ((center.pos.y.0 - 16.0) / 22.0).round() as i32,
            );
            all_bores.insert(slot);
            if slot == picked_slot {
                expected_picked.insert(value.id);
            }
        }
        assert_eq!(all_bores.len(), bore_count);
        assert!(!expected_picked.is_empty());
        let face_ids = |binding: &str| {
            memory[binding]
                .as_slice()
                .unwrap()
                .iter()
                .map(|face| match face {
                    KclValue::Face { value } => {
                        assert_eq!(value.parent_solid.solid_id, owner);
                        value.id
                    }
                    _ => panic!("expected a bore face"),
                })
                .collect::<HashSet<_>>()
        };
        assert_eq!(face_ids("plateTagWalls"), face_ids("allWalls"));
        assert_eq!(face_ids("lateWalls"), expected_picked);
        let selected = *expected_picked.iter().next().unwrap();
        let queries = ctx
            .cached_fillet_face_queries(&program, "plate", None, owner, &[selected])
            .await
            .unwrap();
        assert!(matches!(
            queries.as_slice(),
            [Some((SketchFaceReference::WallQuery {
                from: FaceQuerySource::CapturedTag { output_index: Some(picked), tag, .. },
                segment: Some(_),
            }, faces))] if *picked == index && tag == "holeRegion"
                && faces.iter().copied().collect::<HashSet<_>>() == expected_picked
        ));
        assert_eq!(
            face_ids("pickedWalls"),
            expected_picked,
            "wrong bore for pattern index {index}"
        );
    }
    ctx.engine.close().await;
}
