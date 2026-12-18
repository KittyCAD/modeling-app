use super::*;

#[tokio::test]
#[ignore = "requires a local Engine"]
async fn local_engine_closing_revolve_keeps_wall_and_removes_caps() {
    let ctx = connect_probe_engine(false).await;
    tokio::time::timeout(Duration::from_secs(30), async {
        let fixture = include_str!("revolve_caps.kcl");
        for (angle, cap_count) in [(270, 1), (360, 0)] {
            let program = fixture.replace("270deg", &format!("{angle}deg"));
            let (outcome, state) = execute(&ctx, &program).await;
            let ring = outcome.test_program_memory["ring"].as_solid().unwrap();
            check_compact_swept_faces(&ctx, &state, &outcome, ring).await;

            let [outward] = face_ids(&outcome, "outside", ring.id).try_into().unwrap();
            check_face_owner(&ctx, ring.id, outward).await;
            assert!(face_ids(&outcome, "extrudeStart", ring.id).is_empty());
            for (tagged, indexed, expected) in [
                ("start", "indexedStart", ring.start_cap_id),
                ("end", "indexedEnd", ring.end_cap_id),
            ] {
                let caps = face_ids(&outcome, tagged, ring.id);
                assert_eq!(caps, face_ids(&outcome, indexed, ring.id));
                assert_eq!(caps.len(), cap_count);
                assert_eq!(caps.first().copied(), expected);
                if let Some(face) = expected {
                    check_face_owner(&ctx, ring.id, face).await;
                }
            }
        }
    })
    .await
    .expect("timed out checking the revolve");
    ctx.engine.close().await;
}

#[tokio::test]
#[ignore = "requires a local Engine"]
async fn local_engine_ordinary_sweep_resolves_wall_from_its_region_segment() {
    let ctx = connect_probe_engine(false).await;
    tokio::time::timeout(Duration::from_secs(30), async {
        let program = include_str!("ordinary_sweep.kcl");
        let (outcome, state) = execute(&ctx, program).await;
        let swept = outcome.test_program_memory["swept"].as_solid().unwrap();
        check_compact_swept_faces(&ctx, &state, &outcome, swept).await;
        let [front] = face_ids(&outcome, "front", swept.id).try_into().unwrap();
        let [right] = face_ids(&outcome, "right", swept.id).try_into().unwrap();
        assert_ne!(front, right);
        assert!(face_ids(&outcome, "extrudeStart", swept.id).is_empty());
        for face in [front, right] {
            check_face_owner(&ctx, swept.id, face).await;
        }
        let OkModelingCmdResponse::FaceGetCenter(front_center) =
            send(&ctx, mcmd::FaceGetCenter::builder().object_id(front).build().into())
                .await
                .unwrap()
        else {
            panic!("expected the swept wall center");
        };
        assert!((front_center.pos.y.0 + 2.0).abs() < 1e-6);
    })
    .await
    .expect("timed out checking the sweep");
    ctx.engine.close().await;
}

#[tokio::test]
#[ignore = "requires a local Engine with compact extrusion reports"]
async fn local_engine_extrusion_report_keeps_both_walls_of_one_segment() {
    let ctx = connect_probe_engine(false).await;
    let program = r#"@settings(kclVersion = 3.0, defaultLengthUnit = mm, experimentalFeatures = allow)

profile = sketch(on = XY) {
  line1 = line(start = [var -13mm, var -4mm], end = [var 13mm, var -4mm])
  line2 = line(start = [var 13mm, var -4mm], end = [var 13mm, var 4mm])
  line3 = line(start = [var 13mm, var 4mm], end = [var -13mm, var 4mm])
  line4 = line(start = [var -13mm, var 4mm], end = [var -13mm, var -4mm])
  circle1 = circle(start = [var 10mm, var 0mm], center = [var 0mm, var 0mm])
  coincident([line1.end, line2.start])
  coincident([line2.end, line3.start])
  coincident([line3.end, line4.start])
  coincident([line4.end, line1.start])
}
section = region(point = [0mm, 0mm], sketch = profile)
part = extrude(section, length = 8mm)
curved = wallsOf(part, from = section, segment = profile.circle1)
start = capsOf(part, from = extrudeIndex(0), side = START)
end = capsOf(part, from = extrudeIndex(0), side = END)
"#;
    let (outcome, state) = execute(&ctx, program).await;
    let memory = &outcome.test_program_memory;
    let part = memory["part"].as_solid().unwrap();
    let walls = check_compact_swept_faces(&ctx, &state, &outcome, part).await;
    let mut curved = HashSet::new();
    let mut sides = HashSet::new();
    for wall in walls {
        let OkModelingCmdResponse::FaceGetCenter(center) =
            send(&ctx, mcmd::FaceGetCenter::builder().object_id(wall).build().into())
                .await
                .unwrap()
        else {
            panic!("expected a wall center");
        };
        if center.pos.x.0.abs() > 8.0 {
            sides.insert(center.pos.x.0.is_sign_positive());
            curved.insert(wall);
        }
    }
    assert_eq!(sides, HashSet::from([false, true]));
    assert_eq!(
        face_ids(&outcome, "curved", part.id)
            .into_iter()
            .collect::<HashSet<_>>(),
        curved
    );
    assert_eq!(face_ids(&outcome, "start", part.id), [part.start_cap_id.unwrap()]);
    assert_eq!(face_ids(&outcome, "end", part.id), [part.end_cap_id.unwrap()]);
    ctx.engine.close().await;
}

async fn check_compact_swept_faces(
    ctx: &ExecutorContext,
    state: &ExecState,
    outcome: &ExecOutcome,
    solid: &crate::execution::Solid,
) -> HashSet<Uuid> {
    use kittycad_modeling_cmds::shared::ExtrusionFaceCapType;
    assert!(
        !state.global.root_module_artifacts.commands.iter().any(|command| {
            matches!(&command.command, ModelingCmd::Solid3dGetExtrusionFaceInfo(params) if params.object_id == solid.id)
        }),
        "compact report should avoid the legacy query"
    );
    let OkModelingCmdResponse::Solid3dGetExtrusionFaceInfo(legacy) = send(
        ctx,
        mcmd::Solid3dGetExtrusionFaceInfo::builder()
            .object_id(solid.id)
            .build()
            .into(),
    )
    .await
    .unwrap() else {
        panic!("expected legacy face information");
    };

    let walls: HashSet<_> = legacy
        .faces
        .iter()
        .filter(|face| face.cap == ExtrusionFaceCapType::None)
        .filter_map(|face| face.face_id)
        .collect();
    let start = legacy
        .faces
        .iter()
        .find(|face| matches!(face.cap, ExtrusionFaceCapType::Bottom | ExtrusionFaceCapType::Both))
        .and_then(|face| face.face_id);
    let end = legacy
        .faces
        .iter()
        .find(|face| matches!(face.cap, ExtrusionFaceCapType::Top | ExtrusionFaceCapType::Both))
        .and_then(|face| face.face_id);
    assert_eq!(solid.start_cap_id, start);
    assert_eq!(solid.end_cap_id, end);
    assert_eq!(
        solid
            .value
            .iter()
            .map(|surface| surface.face_id())
            .filter(|face| Some(*face) != start && Some(*face) != end)
            .collect::<HashSet<_>>(),
        walls
    );
    for &wall in &walls {
        assert!(matches!(
            outcome.artifact_graph.get(&wall.into()),
            Some(crate::execution::Artifact::Wall(_))
        ));
    }
    walls
}

fn face_ids(outcome: &ExecOutcome, variable: &str, owner: Uuid) -> Vec<Uuid> {
    outcome.test_program_memory[variable]
        .as_slice()
        .unwrap()
        .iter()
        .map(|face| {
            let KclValue::Face { value } = face else {
                panic!("expected a face");
            };
            assert_eq!(value.parent_solid.solid_id, owner);
            value.id
        })
        .collect()
}

async fn check_face_owner(ctx: &ExecutorContext, owner: Uuid, face: Uuid) {
    let OkModelingCmdResponse::EntityGetParentId(response) =
        send(ctx, mcmd::EntityGetParentId::builder().entity_id(face).build().into())
            .await
            .unwrap()
    else {
        panic!("expected a face owner");
    };
    assert_eq!(response.entity_id, owner);
}

#[tokio::test]
#[ignore = "requires a local Engine with sketch-on-face merge reports"]
async fn local_engine_merged_boss_keeps_base_and_boss_face_selectors() {
    let ctx = connect_probe_engine(false).await;
    tokio::time::timeout(Duration::from_secs(30), async {
        let fixture = include_str!("merged_boss.kcl");
        for front_y in [4, 0] {
            for height in [8, 11] {
                let program = fixture
                    .replace("frontY = 4mm", &format!("frontY = {front_y}mm"))
                    .replace("bossHeight = 8mm", &format!("bossHeight = {height}mm"));
                let (outcome, _) = execute(&ctx, &program).await;
                let owner = outcome.test_program_memory["raised"].as_solid().unwrap().id;
                assert_eq!(owner, outcome.test_program_memory["base"].as_solid().unwrap().id);

                let [original_wall] = face_ids(&outcome, "fromBase", owner).try_into().unwrap();
                let [boss_wall] = face_ids(&outcome, "fromBoss", owner).try_into().unwrap();
                let [boss_top] = face_ids(&outcome, "bossTop", owner).try_into().unwrap();
                assert_ne!(original_wall, boss_wall);
                for (face, expected_y, expected_z) in [
                    (original_wall, 0.0, 5.0),
                    (boss_wall, f64::from(front_y), 10.0 + f64::from(height) / 2.0),
                    (boss_top, (12.0 + f64::from(front_y)) / 2.0, 10.0 + f64::from(height)),
                ] {
                    check_face_owner(&ctx, owner, face).await;
                    let OkModelingCmdResponse::FaceGetCenter(center) =
                        send(&ctx, mcmd::FaceGetCenter::builder().object_id(face).build().into())
                            .await
                            .unwrap()
                    else {
                        panic!("expected a face center");
                    };
                    assert!((center.pos.y.0 - expected_y).abs() < 1e-5, "{center:?}");
                    assert!((center.pos.z.0 - expected_z).abs() < 1e-5, "{center:?}");
                }

                let OkModelingCmdResponse::Solid3dGetCommonEdge(common) = send(
                    &ctx,
                    mcmd::Solid3dGetCommonEdge::builder()
                        .object_id(owner)
                        .face_ids([boss_wall, boss_top])
                        .build()
                        .into(),
                )
                .await
                .unwrap() else {
                    panic!("expected a common-edge response");
                };
                let edge = common.edge.expect("edge between the boss wall and cap");
                check_face_owner(&ctx, owner, edge).await;
                let OkModelingCmdResponse::CurveGetEndPoints(ends) =
                    send(&ctx, mcmd::CurveGetEndPoints::builder().curve_id(edge).build().into())
                        .await
                        .unwrap()
                else {
                    panic!("expected edge endpoints");
                };
                let mut ends = [ends.start, ends.end];
                ends.sort_by(|a, b| a.x.0.total_cmp(&b.x.0));
                for (point, x) in ends.into_iter().zip([10.0, 30.0]) {
                    assert!((point.x.0 - x).abs() < 1e-5, "{point:?}");
                    assert!((point.y.0 - f64::from(front_y)).abs() < 1e-5, "{point:?}");
                    assert!((point.z.0 - (10.0 + f64::from(height))).abs() < 1e-5, "{point:?}");
                }
            }
        }
    })
    .await
    .expect("timed out checking merged boss selectors");
    ctx.engine.close().await;
}
