use std::time::Duration;

use indexmap::IndexSet;
use kittycad_modeling_cmds::each_cmd as mcmd;
use kittycad_modeling_cmds::ok_response::OkModelingCmdResponse;

use crate::execution::KclValue;

#[tokio::test]
#[ignore = "requires a local Engine with edge cut and copy change reports"]
async fn local_engine_tangent_chamfer_queries_preserve_generated_faces_through_clone() {
    const PROGRAM: &str = r#"@settings(kclVersion = 3.0, defaultLengthUnit = mm, experimentalFeatures = allow)
profile = sketch(on = XY) {
  lower = line(start = [0mm, 0mm], end = [30mm, 0mm])
  right = line(start = [30mm, 0mm], end = [30mm, 20mm])
  upper = line(start = [30mm, 20mm], end = [0mm, 20mm])
  curve = arc(start = [0mm, 20mm], end = [0mm, 0mm], center = [0mm, 10mm])
}
section = region(point = [15mm, 10mm], sketch = profile)
base = extrude(section, length = 12mm, tagEnd = $topCap)
beveled = chamfer(
  base,
  edges = [{ sideFaces = [section.tags.lower, base.faces.topCap] }],
  length = 1mm,
  tag = $rimBevel,
  tangentChain = true,
)
byTag = edgeCutFacesOf(beveled, from = beveled.tags.rimBevel)
byIndex = edgeCutFacesOf(beveled, from = chamferIndex(0))
missing = edgeCutFacesOf(beveled, from = filletIndex(0))
copied = clone(beveled)[0]
copies = edgeCutFacesOf(copied, from = copied.tags.rimBevel)
"#;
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
#[ignore = "requires a local Engine with Boolean fallback change reports"]
async fn local_engine_boolean_fallback_tracks_bridge_faces_and_edges() {
    const CHAMFER: &str = include_str!("fallback_bridge.kcl");
    let fillet = CHAMFER
        .replace("chamfer(body", "fillet(body")
        .replace("length = 4mm", "radius = 8mm");
    for program in [CHAMFER, &fillet] {
        let ctx = super::connect_probe_engine(false).await;
        tokio::time::timeout(Duration::from_secs(30), check_fallback_bridge(&ctx, program))
            .await
            .expect("timed out checking Boolean fallback lineage");
        ctx.engine.close().await;
    }
}

async fn check_fallback_bridge(ctx: &crate::execution::ExecutorContext, program: &str) {
    let (outcome, state) = super::execute(ctx, program).await;
    let memory = &outcome.test_program_memory;
    let result = memory["beveled"].as_solid().unwrap();
    assert_eq!(result.id, memory["body"].as_solid().unwrap().id);
    let original_edge = memory["bridgeEdge"].as_uuid().expect("pre-cut bridge edge");
    let sources = state.body_face_sources(result).expect("fallback face history");
    let generated: Vec<_> = sources.generated_faces().collect();
    assert_eq!(generated.len(), 1);
    assert_eq!(
        generated[0].0.source,
        super::super::GeneratedFrom::Edge {
            owner: result.id,
            id: original_edge,
        },
    );
    let face_ids = |name: &str| -> Vec<_> {
        memory[name]
            .as_slice()
            .unwrap()
            .iter()
            .map(|face| {
                let KclValue::Face { value } = face else {
                    panic!("expected a face in {name}");
                };
                assert_eq!(value.parent_solid.solid_id, result.id);
                value.id
            })
            .collect()
    };
    let tops = face_ids("tops");
    let bevels = face_ids("bevels");
    assert_eq!(tops.len(), 2);
    assert_eq!(bevels.len(), 2);
    assert_eq!(
        bevels.iter().copied().collect::<IndexSet<_>>(),
        generated[0].1.iter().copied().collect::<IndexSet<_>>()
    );

    let mut pieces = IndexSet::new();
    let mut adjoining_edges = IndexSet::new();
    for top in tops {
        let OkModelingCmdResponse::FaceGetCenter(center) =
            super::send(ctx, mcmd::FaceGetCenter::builder().object_id(top).build().into())
                .await
                .unwrap()
        else {
            panic!("expected a surviving cap center");
        };
        let piece = |x: f64| match x {
            x if x <= 16.0 + 1e-6 => 0,
            x if x >= 24.0 - 1e-6 => 1,
            _ => panic!("unexpected face or edge in the bridge at x={x}"),
        };
        let side = piece(center.pos.x.0);
        assert!(pieces.insert(side));
        assert!((center.pos.z.0 - 2.0).abs() < 1e-6);

        let mut edges = Vec::new();
        for &bevel in &bevels {
            let OkModelingCmdResponse::Solid3dGetCommonEdge(common) = super::send(
                ctx,
                mcmd::Solid3dGetCommonEdge::builder()
                    .object_id(result.id)
                    .face_ids([top, bevel])
                    .build()
                    .into(),
            )
            .await
            .unwrap() else {
                panic!("expected a common-edge response");
            };
            edges.extend(common.edge);
        }
        let [edge] = edges.as_slice() else {
            panic!("expected one bevel edge on each surviving cap");
        };
        assert!(adjoining_edges.insert(*edge));
        let OkModelingCmdResponse::CurveGetEndPoints(ends) =
            super::send(ctx, mcmd::CurveGetEndPoints::builder().curve_id(*edge).build().into())
                .await
                .unwrap()
        else {
            panic!("expected edge endpoints");
        };
        assert!(
            [ends.start, ends.end]
                .iter()
                .all(|point| { piece(point.x.0) == side && (point.z.0 - 2.0).abs() < 1e-6 })
        );
    }
}
