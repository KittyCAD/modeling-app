use super::*;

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
    let ctx = connect_probe_engine(false).await;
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

    }
    ctx.engine.close().await;
}
