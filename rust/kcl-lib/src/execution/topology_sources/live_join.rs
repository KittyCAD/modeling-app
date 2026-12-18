use super::*;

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

        let mut joined_faces = Vec::new();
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
            joined_faces.push(face.id);
            let OkModelingCmdResponse::EntityGetParentId(owner) = send(
                &ctx,
                mcmd::EntityGetParentId::builder().entity_id(face.id).build().into(),
            )
            .await
            .unwrap() else {
                panic!("expected the live face owner");
            };
            assert_eq!(owner.entity_id, joined_id);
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

        let OkModelingCmdResponse::Solid3dGetCommonEdge(common) = send(
            &ctx,
            mcmd::Solid3dGetCommonEdge::builder()
                .object_id(joined_id)
                .face_ids(joined_faces.try_into().unwrap())
                .build()
                .into(),
        )
        .await
        .unwrap() else {
            panic!("expected a common-edge response");
        };
        let seam = common.edge.expect("seam between the original faces");
        let OkModelingCmdResponse::CurveGetEndPoints(ends) =
            send(&ctx, mcmd::CurveGetEndPoints::builder().curve_id(seam).build().into())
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
