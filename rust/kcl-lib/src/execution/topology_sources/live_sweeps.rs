use super::*;

#[tokio::test]
#[ignore = "requires a local Engine"]
async fn local_engine_closing_revolve_keeps_wall_and_removes_caps() {
    let ctx = connect_probe_engine(false).await;
    tokio::time::timeout(Duration::from_secs(30), async {
        let fixture = include_str!("revolve_caps.kcl");
        for (angle, cap_count) in [(270, 1), (360, 0)] {
            let program = fixture.replace("270deg", &format!("{angle}deg"));
            let (outcome, _) = execute(&ctx, &program).await;
            let ring = outcome.test_program_memory["ring"].as_solid().unwrap();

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
        let (outcome, _) = execute(&ctx, program).await;
        let swept = outcome.test_program_memory["swept"].as_solid().unwrap();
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
