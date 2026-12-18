use std::time::Duration;

use indexmap::IndexSet;

use crate::execution::KclValue;

#[tokio::test]
#[ignore = "requires a local Engine with edge cut and copy change reports"]
async fn local_engine_tangent_chamfer_queries_preserve_generated_faces_through_clone() {
    const PROGRAM: &str = concat!(
        include_str!("tangent_bevel.kcl"),
        r#"
byTag = edgeCutFacesOf(beveled, from = beveled.tags.rimBevel)
byIndex = edgeCutFacesOf(beveled, from = chamferIndex(0))
missing = edgeCutFacesOf(beveled, from = filletIndex(0))
front = wallsOf(beveled, from = section, segment = profile.lower)
frontBevel = adjacentFaces(byTag, to = front, expectCount = 1)
cap = capsOf(beveled, from = extrudeIndex(0), side = END)
capEdge = edgesOf(beveled, sideFaces = [frontBevel, cap], expectCount = 1)
assertEmpty = adjacentFaces(frontBevel, to = [], expectCount = 0)
assertDistinct = adjacentFaces(frontBevel, to = frontBevel, expectCount = 0)
copied = clone(beveled)[0]
copies = edgeCutFacesOf(copied, from = copied.tags.rimBevel)
assertOwner = adjacentFaces(frontBevel, to = copies, expectCount = 0)
"#
    );
    let ctx = super::connect_probe_engine(false).await;
    let (outcome, state) = tokio::time::timeout(Duration::from_secs(30), super::execute(&ctx, PROGRAM))
        .await
        .expect("timed out executing the tangent chamfer");
    let memory = &outcome.test_program_memory;
    let faces = |name: &str| {
        memory[name]
            .clone()
            .into_array()
            .into_iter()
            .map(|face| match face {
                KclValue::Face { value } => (value.parent_solid.solid_id, value.id),
                _ => panic!("expected a face"),
            })
            .collect::<IndexSet<_>>()
    };
    let original = faces("byTag");
    assert_eq!(original.len(), 3);
    assert_eq!(faces("byIndex"), original);
    let selected = faces("frontBevel");
    assert_eq!(selected.len(), 1);
    assert!(selected.is_subset(&original));
    assert!(faces("assertEmpty").is_empty());
    assert!(faces("assertDistinct").is_empty());
    assert!(faces("assertOwner").is_empty());
    let (_, selected_id) = *selected.first().unwrap();
    let center = super::send(
        &ctx,
        kittycad_modeling_cmds::each_cmd::FaceGetCenter::builder()
            .object_id(selected_id)
            .build()
            .into(),
    )
    .await
    .unwrap();
    let kittycad_modeling_cmds::ok_response::OkModelingCmdResponse::FaceGetCenter(center) = center else {
        panic!("expected a face center");
    };
    assert!((center.pos.y.0 - 0.5).abs() < 1e-6 && (center.pos.z.0 - 11.5).abs() < 1e-6);
    let cap_edge = memory["capEdge"].clone().into_array();
    let [KclValue::Uuid { value: edge_id, .. }] = cap_edge.as_slice() else {
        panic!("expected one cap edge");
    };
    let ends = super::send(
        &ctx,
        kittycad_modeling_cmds::each_cmd::CurveGetEndPoints::builder()
            .curve_id(*edge_id)
            .build()
            .into(),
    )
    .await
    .unwrap();
    let kittycad_modeling_cmds::ok_response::OkModelingCmdResponse::CurveGetEndPoints(ends) = ends else {
        panic!("expected edge endpoints");
    };
    assert!(
        [ends.start, ends.end]
            .iter()
            .all(|p| (p.y.0 - 1.0).abs() < 1e-6 && (p.z.0 - 12.0).abs() < 1e-6)
    );
    assert!(faces("missing").is_empty());
    let copies = faces("copies");
    assert_eq!(copies.len(), 3);
    let beveled = memory["beveled"].as_solid().unwrap();
    let cloned = memory["copied"].as_solid().unwrap();
    assert!(original.iter().all(|(owner, _)| *owner == beveled.id));
    assert!(
        copies
            .iter()
            .all(|(owner, id)| *owner == cloned.id && !original.iter().any(|(_, original)| original == id))
    );
    let sources = state.body_face_sources(beveled).unwrap();
    let pre_cut_edges: IndexSet<_> = sources.generated_faces().map(|(source, _)| source.source).collect();
    assert_eq!(pre_cut_edges.len(), 3);
    assert!(state.body_face_sources(memory["base"].as_solid().unwrap()).is_none());
    ctx.engine.close().await;
}

#[tokio::test]
#[ignore = "requires a local Engine with edge cut change reports"]
async fn local_engine_multi_edge_fillet_tag_names_all_rounds() {
    let base = include_str!("two_cut.kcl")
        .split_once("toolSketch =")
        .unwrap()
        .0
        .replace(
            "defaultLengthUnit = mm)",
            "defaultLengthUnit = mm, experimentalFeatures = allow)",
        );
    let program = format!(
        "{base}{}",
        r#"
top = capsOf(base, from = extrudeIndex(0), side = END, expectCount = 1)
front = wallsOf(base, from = regionIndex(0), segment = baseSketch.side0, expectCount = 1)
back = wallsOf(base, from = regionIndex(0), segment = baseSketch.side2, expectCount = 1)
frontEdge = edgesOf(base, sideFaces = [front, top], expectCount = 1)
backEdge = edgesOf(base, sideFaces = [back, top], expectCount = 1)
rounded = fillet(base, edges = concat(frontEdge, items = backEdge), radius = 1mm, tangentChain = false, tag = $rounds)
byTag = edgeCutFacesOf(rounded, from = rounded.tags.rounds, expectCount = 2)
byIndex = edgeCutFacesOf(rounded, from = filletIndex(0), expectCount = 2)
frontAfter = wallsOf(rounded, from = regionIndex(0), segment = baseSketch.side0, expectCount = 1)
backAfter = wallsOf(rounded, from = regionIndex(0), segment = baseSketch.side2, expectCount = 1)
frontRound = adjacentFaces(byTag, to = frontAfter, expectCount = 1)
backRound = adjacentFaces(byTag, to = backAfter, expectCount = 1)
"#
    );
    let ctx = super::connect_probe_engine(false).await;
    let (outcome, _) = tokio::time::timeout(Duration::from_secs(30), super::execute(&ctx, &program))
        .await
        .expect("timed out executing the multi-edge fillet");
    let memory = &outcome.test_program_memory;
    let owner = memory["rounded"].as_solid().unwrap().id;
    let face_ids = |name: &str| {
        memory[name]
            .as_slice()
            .unwrap()
            .iter()
            .map(|face| match face {
                KclValue::Face { value } => {
                    assert_eq!(value.parent_solid.solid_id, owner);
                    value.id
                }
                _ => panic!("expected a face"),
            })
            .collect::<IndexSet<_>>()
    };
    let tagged = face_ids("byTag");
    assert_eq!(tagged.len(), 2);
    assert_eq!(tagged, face_ids("byIndex"));
    assert_eq!(
        tagged,
        face_ids("frontRound")
            .into_iter()
            .chain(face_ids("backRound"))
            .collect::<IndexSet<_>>()
    );
    ctx.engine.close().await;
}

#[tokio::test]
#[ignore = "requires a local Engine with extrusion face sources"]
async fn local_engine_support_faces_reject_wrong_owner_and_curvature() {
    let fixture = r#"
@settings(kclVersion = 3.0, defaultLengthUnit = mm, experimentalFeatures = allow)
profile = sketch(on = XY) {
  ring = circle(start = [var 10mm, var 0mm], center = [var 0mm, var 0mm])
}
section = region(segments = [profile.ring])
cylinder = extrude(section, length = 10mm)
top = capsOf(cylinder, from = extrudeIndex(0), side = END, expectCount = 1)[0]
wall = wallsOf(cylinder, from = regionIndex(0), segment = profile.ring, expectCount = 1)[0]
copy = clone(cylinder)[0]
"#;
    let ctx = super::connect_probe_engine(false).await;
    for (call, diagnostic) in [
        (
            "planeOf(copy, face = top)",
            "The selected face belongs to a different solid.",
        ),
        ("planeOf(cylinder, face = wall)", "doesn't lie on any plane"),
    ] {
        let program = crate::Program::parse_no_errs(&format!("{fixture}\n{call}")).unwrap();
        let error = ctx.run_with_caching(program).await.unwrap_err();
        assert!(error.to_string().contains(diagnostic), "{error:?}");
    }
    ctx.engine.close().await;
}

#[tokio::test]
#[ignore = "requires a local Engine with Boolean fallback change reports"]
async fn local_engine_boolean_fallback_tracks_bridge_faces_and_edges() {
    const FIXTURE: &str = include_str!("fallback_bridge.kcl");
    const QUERIES: &str = r#"
tops = capsOf(beveled, from = extrudeIndex(0), side = END, expectCount = 2)
bevels = edgeCutFacesOf(beveled, from = beveled.tags.bridgeBevel, expectCount = 2)
leftWall = wallsOf(beveled, from = beveled.tags.outline, segment = profile.line8, expectCount = 1)
rightWall = wallsOf(beveled, from = beveled.tags.outline, segment = profile.line2, expectCount = 1)
leftTop = adjacentFaces(tops, to = leftWall, expectCount = 1)
rightTop = adjacentFaces(tops, to = rightWall, expectCount = 1)
leftEdge = edgesOf(beveled, sideFaces = [leftTop, bevels], expectCount = 1)
rightEdge = edgesOf(beveled, sideFaces = [rightTop, bevels], expectCount = 1)
"#;

    let fillet = FIXTURE
        .replace("chamfer(body", "fillet(body")
        .replace("length = 4mm", "radius = 8mm");
    for fixture in [FIXTURE, fillet.as_str()] {
        let ctx = super::connect_probe_engine(false).await;
        tokio::time::timeout(
            Duration::from_secs(30),
            check_fallback_bridge(&ctx, &format!("{fixture}{QUERIES}")),
        )
        .await
        .expect("timed out checking the Boolean fallback");
        ctx.engine.close().await;
    }
}

async fn check_fallback_bridge(ctx: &crate::execution::ExecutorContext, program: &str) {
    let (outcome, state) = super::execute(ctx, program).await;
    let memory = &outcome.test_program_memory;
    let result = memory["beveled"].as_solid().unwrap();
    assert_eq!(result.id, memory["body"].as_solid().unwrap().id);
    let [KclValue::Uuid { value: source, .. }] = memory["bridgeEdge"].as_slice().unwrap() else {
        panic!("expected one pre-cut edge");
    };
    let sources = state.body_face_sources(result).unwrap();
    let generated: Vec<_> = sources.generated_faces().collect();
    assert_eq!(generated.len(), 1);
    assert_eq!(
        generated[0].0.source,
        super::super::GeneratedFrom::Edge {
            owner: result.id,
            id: *source,
        }
    );
    assert_eq!(generated[0].1.len(), 2);

    for (top, edge, left) in [("leftTop", "leftEdge", true), ("rightTop", "rightEdge", false)] {
        let [KclValue::Face { value: face }] = memory[top].as_slice().unwrap() else {
            panic!("expected one top face");
        };
        assert_eq!(face.parent_solid.solid_id, result.id);
        let center = super::send(
            ctx,
            kittycad_modeling_cmds::each_cmd::FaceGetCenter::builder()
                .object_id(face.id)
                .build()
                .into(),
        )
        .await
        .unwrap();
        let kittycad_modeling_cmds::ok_response::OkModelingCmdResponse::FaceGetCenter(center) = center else {
            panic!("expected a face center");
        };
        let on_piece = |x| if left { x <= 16.0 + 1e-6 } else { x >= 24.0 - 1e-6 };
        assert!(on_piece(center.pos.x.0) && (center.pos.z.0 - 2.0).abs() < 1e-6);

        let [KclValue::Uuid { value: edge_id, .. }] = memory[edge].as_slice().unwrap() else {
            panic!("expected one bevel edge");
        };
        let ends = super::send(
            ctx,
            kittycad_modeling_cmds::each_cmd::CurveGetEndPoints::builder()
                .curve_id(*edge_id)
                .build()
                .into(),
        )
        .await
        .unwrap();
        let kittycad_modeling_cmds::ok_response::OkModelingCmdResponse::CurveGetEndPoints(ends) = ends else {
            panic!("expected edge endpoints");
        };
        assert!(
            [ends.start, ends.end]
                .iter()
                .all(|p| on_piece(p.x.0) && (p.z.0 - 2.0).abs() < 1e-6)
        );
    }
}
