use super::*;

#[tokio::test]
#[ignore = "requires a local Engine with shell and subtraction reports"]
async fn local_engine_shell_preserves_the_rim_and_resolves_the_inner_wall_after_shaving() {
    let ctx = connect_probe_engine(false).await;
    tokio::time::timeout(Duration::from_secs(30), async {
        let fixture = include_str!("shell_shave.kcl");
        let (outcome, _) = execute(&ctx, fixture).await;
        let variables = &outcome.test_program_memory;
        let face = |name: &str| {
            let [KclValue::Face { value }] = variables[name].as_slice().unwrap() else {
                panic!("expected exactly one face for {name}");
            };
            value
        };
        let old_outer = face("outer");
        let inner = face("inner");
        let rim = face("rim");
        assert_eq!(rim.id, face("cap").id);
        assert_ne!(old_outer.id, inner.id);
        assert_ne!(inner.id, rim.id);
        assert_eq!(inner.parent_solid.solid_id, old_outer.parent_solid.solid_id);
        assert_eq!(rim.parent_solid.solid_id, old_outer.parent_solid.solid_id);
        assert!(variables["noInsideCap"].as_slice().unwrap().is_empty());

        // The live wall query is empty; the captured source still identifies its inside wall.
        assert!(variables["liveOuter"].as_slice().unwrap().is_empty());
        let surviving_inner = face("survivingInner");
        let trimmed_owner = variables["trimmed"].as_solid().unwrap().id;
        assert_eq!(surviving_inner.id, inner.id);
        assert_eq!(surviving_inner.parent_solid.solid_id, trimmed_owner);
        let OkModelingCmdResponse::EntityGetParentId(owner) = send(
            &ctx,
            mcmd::EntityGetParentId::builder()
                .entity_id(surviving_inner.id)
                .build()
                .into(),
        )
        .await
        .unwrap() else {
            panic!("expected the face owner");
        };
        assert_eq!(owner.entity_id, trimmed_owner);
        let OkModelingCmdResponse::FaceGetCenter(center) = send(
            &ctx,
            mcmd::FaceGetCenter::builder()
                .object_id(surviving_inner.id)
                .build()
                .into(),
        )
        .await
        .unwrap() else {
            panic!("expected the surviving wall center");
        };
        assert!((center.pos.y.0 + 12.0).abs() < 1e-6);
    })
    .await
    .expect("timed out checking shell and shave");
    ctx.engine.close().await;
}
