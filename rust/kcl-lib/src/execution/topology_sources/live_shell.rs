use super::*;

#[tokio::test]
#[ignore = "requires a local Engine with shell and subtraction reports"]
async fn local_engine_shell_preserves_the_rim_and_resolves_the_inner_wall_after_shaving() {
    let ctx = connect_local_engine(None).await;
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
        assert_eq!(variables["rimEdge"].as_slice().unwrap().len(), 1);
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

#[tokio::test]
#[ignore = "requires a local Engine with shell and intersection reports"]
async fn local_engine_intersect_keeps_shell_associations_on_the_result() {
    let ctx = connect_probe_engine(false).await;
    let (tray, _) = include_str!("shell_shave.kcl").split_once("shave = ").unwrap();
    let program = format!(
        "{tray}{}",
        r#"
clipSketch = sketch(on = XY) {
  front = line(start = [-20mm, -20mm], end = [20mm, -20mm])
  right = line(start = [20mm, -20mm], end = [20mm, 8mm])
  back = line(start = [20mm, 8mm], end = [-20mm, 8mm])
  left = line(start = [-20mm, 8mm], end = [-20mm, -20mm])
}
clipRegion = region(segments = [clipSketch.front, clipSketch.right, clipSketch.back, clipSketch.left])
clip = extrude(clipRegion, length = 18mm) |> translate(z = -2mm)
clipped = intersect([tray, clip])[0]
liveOuter = wallsOf(clipped, from = baseRegion, segment = baseSketch.line1, expectCount = 1)
byOriginal = innerFacesOf(clipped, correspondingTo = outer)
byLiveOuter = innerFacesOf(clipped, correspondingTo = liveOuter)
fromBoth = innerFacesOf(clipped, correspondingTo = concat(outer, items = liveOuter))
"#
    );
    let (outcome, _) = tokio::time::timeout(Duration::from_secs(30), execute(&ctx, &program))
        .await
        .expect("timed out checking the intersected shell");
    let variables = &outcome.test_program_memory;
    let face = |name: &str| {
        let [KclValue::Face { value }] = variables[name].as_slice().unwrap() else {
            panic!("expected exactly one face for {name}");
        };
        value
    };

    let owner = variables["clipped"].as_solid().unwrap().id;
    assert_ne!(face("outer").parent_solid.solid_id, owner);
    assert_eq!(face("liveOuter").parent_solid.solid_id, owner);
    for name in ["byOriginal", "byLiveOuter", "fromBoth"] {
        assert_eq!(face(name).id, face("inner").id);
        assert_eq!(face(name).parent_solid.solid_id, owner);
    }
    let OkModelingCmdResponse::FaceGetCenter(center) = send(
        &ctx,
        mcmd::FaceGetCenter::builder()
            .object_id(face("byLiveOuter").id)
            .build()
            .into(),
    )
    .await
    .unwrap() else {
        panic!("expected the surviving inner wall center");
    };
    assert!((center.pos.y.0 + 12.0).abs() < 1e-6);
    ctx.engine.close().await;
}

#[tokio::test]
#[ignore = "requires a local Engine with shell, copy and subtraction reports"]
async fn local_engine_split_shell_copy_can_query_its_inner_lip_from_its_own_outer_wall() {
    let ctx = connect_probe_engine(false).await;
    let (tray, _) = include_str!("shell_shave.kcl").split_once("shave = ").unwrap();
    let program = format!(
        "{tray}{}",
        r#"
copied = clone(tray)[0] |> translate(x = 40mm)
trays = patternLinear3d(copied, axis = [1, 0, 0], instances = 2, distance = 40mm)
strip = sketch(on = XY) {
  front = line(start = [79mm, -20mm], end = [81mm, -20mm])
  right = line(start = [81mm, -20mm], end = [81mm, 20mm])
  back = line(start = [81mm, 20mm], end = [79mm, 20mm])
  left = line(start = [79mm, 20mm], end = [79mm, -20mm])
}
stripRegion = region(segments = [strip.front, strip.right, strip.back, strip.left])
cutter = extrude(stripRegion, length = 16mm) |> translate(z = -2mm)
cut = subtract([trays[1]], tools = [cutter], separateBodies = false)[0]
outside = wallsOf(cut, from = baseRegion, segment = baseSketch.line1, expectCount = 2)
fromLiveOuter = innerFacesOf(cut, correspondingTo = outside, expectCount = 2)
fromOriginalOuter = innerFacesOf(cut, correspondingTo = outer, expectCount = 2)
fromBoth = innerFacesOf(cut, correspondingTo = concat(outer, items = outside), expectCount = 2)
lips = edgesOf(cut, sideFaces = [fromLiveOuter, capsOf(cut, from = extrudeIndex(0), side = END)], expectCount = 2)
"#
    );
    let (outcome, _) = tokio::time::timeout(Duration::from_secs(30), execute(&ctx, &program))
        .await
        .expect("timed out checking the split tray");
    let owner = outcome.test_program_memory["cut"].as_solid().unwrap().id;
    let faces = |name: &str| {
        outcome.test_program_memory[name]
            .as_slice()
            .unwrap()
            .iter()
            .map(|face| {
                let KclValue::Face { value } = face else {
                    panic!("expected a face in {name}");
                };
                assert_eq!(value.parent_solid.solid_id, owner);
                value.id
            })
            .collect::<HashSet<_>>()
    };
    let live = faces("fromLiveOuter");
    for name in ["fromOriginalOuter", "fromBoth"] {
        assert_eq!(live, faces(name));
    }
    ctx.engine.close().await;
}
