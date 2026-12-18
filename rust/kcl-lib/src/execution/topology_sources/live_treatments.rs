use std::time::Duration;

use indexmap::IndexSet;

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
