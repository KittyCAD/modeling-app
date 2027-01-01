//! Construction sources captured while a body is being created.

use std::collections::HashMap;
use std::sync::Arc;

use indexmap::IndexMap;
use uuid::Uuid;

use super::ArtifactId;
use super::ExtrudeSurface;
use super::Solid;
use crate::SourceRange;

/// An Engine UUID can outlive the KCL value that describes its topology.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) struct BodyRevision {
    owner: Uuid,
    revision: Uuid,
}

impl From<&Solid> for BodyRevision {
    fn from(solid: &Solid) -> Self {
        Self {
            owner: solid.id,
            revision: solid.value_id,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) enum ExtrusionFaceRole {
    Wall {
        /// The original sketch segment. Several clipped curves can come from it.
        segment: Uuid,
        source_range: SourceRange,
    },
    StartCap,
    EndCap,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) struct ExtrusionFaceSource {
    pub occurrence: ArtifactId,
    pub operation_range: SourceRange,
    /// The region or sketch occurrence before extrusion.
    pub profile: ArtifactId,
    pub role: ExtrusionFaceRole,
}

#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct BodyFaceSources {
    faces_by_source: IndexMap<ExtrusionFaceSource, Vec<Uuid>>,
    sources_by_face: IndexMap<Uuid, Vec<ExtrusionFaceSource>>,
}

impl BodyFaceSources {
    fn record(&mut self, face: Uuid, source: ExtrusionFaceSource) {
        let faces = self.faces_by_source.entry(source).or_default();
        if !faces.contains(&face) {
            faces.push(face);
            self.sources_by_face.entry(face).or_default().push(source);
        }
    }

    // The runtime-lineage reader will use this pair of lookups.
    #[allow(dead_code)]
    pub(crate) fn faces(&self, source: ExtrusionFaceSource) -> &[Uuid] {
        self.faces_by_source.get(&source).map_or(&[], Vec::as_slice)
    }

    #[allow(dead_code)]
    pub(crate) fn sources(&self, face: Uuid) -> &[ExtrusionFaceSource] {
        self.sources_by_face.get(&face).map_or(&[], Vec::as_slice)
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct TopologySources {
    bodies: imbl::HashMap<BodyRevision, Arc<BodyFaceSources>>,
    region_segments: imbl::HashMap<ArtifactId, Arc<HashMap<Uuid, Uuid>>>,
}

impl TopologySources {
    pub(crate) fn record_region(&mut self, region: ArtifactId, segments: HashMap<Uuid, Uuid>) {
        self.region_segments.insert(region, Arc::new(segments));
    }

    pub(crate) fn region_segments(&self, region: ArtifactId) -> Option<Arc<HashMap<Uuid, Uuid>>> {
        self.region_segments.get(&region).cloned()
    }

    pub(crate) fn record_extrusion(
        &mut self,
        solid: &Solid,
        operation_range: SourceRange,
        region_segments: Option<&HashMap<Uuid, Uuid>>,
    ) {
        let Some(profile) = solid.sketch() else {
            return;
        };
        let source = |role| ExtrusionFaceSource {
            occurrence: solid.artifact_id,
            operation_range,
            profile: profile.artifact_id,
            role,
        };
        let mut body = BodyFaceSources::default();
        for wall in &solid.value {
            let (face, curve) = match wall {
                ExtrudeSurface::ExtrudePlane(wall) => (wall.face_id, &wall.geo_meta),
                ExtrudeSurface::ExtrudeArc(wall) => (wall.face_id, &wall.geo_meta),
                ExtrudeSurface::Chamfer(_) | ExtrudeSurface::Fillet(_) => continue,
            };
            // A named cap can also be listed among the extrusion surfaces.
            if Some(face) == solid.start_cap_id || Some(face) == solid.end_cap_id {
                continue;
            }
            let segment = region_segments
                .and_then(|segments| segments.get(&curve.id))
                .copied()
                .unwrap_or(curve.id);
            body.record(
                face,
                source(ExtrusionFaceRole::Wall {
                    segment,
                    source_range: curve.metadata.source_range,
                }),
            );
        }
        for (face, role) in [
            (solid.start_cap_id, ExtrusionFaceRole::StartCap),
            (solid.end_cap_id, ExtrusionFaceRole::EndCap),
        ] {
            if let Some(face) = face {
                body.record(face, source(role));
            }
        }
        self.bodies.insert(solid.into(), Arc::new(body));
    }

    #[allow(dead_code)]
    pub(crate) fn body(&self, revision: BodyRevision) -> Option<&BodyFaceSources> {
        self.bodies.get(&revision).map(Arc::as_ref)
    }

    pub(crate) fn extend(&mut self, other: Self) {
        self.bodies.extend(other.bodies);
        self.region_segments.extend(other.region_segments);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::execution::ExecTestResults;
    use crate::execution::KclValue;
    use crate::execution::SKETCH_OBJECT_META;
    use crate::execution::SKETCH_OBJECT_META_SKETCH;
    use crate::execution::parse_execute;

    const SHARED_SKETCH: &str = r#"@settings(kclVersion = 3.0, defaultLengthUnit = mm)
profile = sketch(on = XY) {
  front = line(start = [var 0mm, var 0mm], end = [var 10mm, var 0mm])
  right = line(start = [var 10mm, var 0mm], end = [var 10mm, var 10mm])
  back = line(start = [var 10mm, var 10mm], end = [var 0mm, var 10mm])
  left = line(start = [var 0mm, var 10mm], end = [var 0mm, var 0mm])
  coincident([front.end, right.start])
  coincident([right.end, back.start])
  coincident([back.end, left.start])
  coincident([left.end, front.start])
}

fn makeBody(@length) {
  section = region(point = [5mm, 5mm], sketch = profile)
  return extrude(section, length = length, method = NEW)
}

first = makeBody(2mm)
second = makeBody(5mm)
"#;

    fn get_var(result: &ExecTestResults, name: &str) -> KclValue {
        result
            .exec_state
            .stack()
            .memory
            .get_from_owned(name, result.mem_env, SourceRange::default(), 0)
            .unwrap()
    }

    #[tokio::test]
    async fn shared_sketch_wall_sources_keep_region_and_extrusion_occurrences_separate() {
        let result = parse_execute(SHARED_SKETCH).await.unwrap();
        let profile = get_var(&result, "profile");
        let profile = profile
            .as_object()
            .unwrap()
            .get(SKETCH_OBJECT_META)
            .unwrap()
            .as_object()
            .unwrap()
            .get(SKETCH_OBJECT_META_SKETCH)
            .unwrap()
            .as_sketch()
            .unwrap();
        let KclValue::Solid { value: first } = get_var(&result, "first") else {
            panic!("expected first extrusion");
        };
        let KclValue::Solid { value: second } = get_var(&result, "second") else {
            panic!("expected second extrusion");
        };

        let first_sources = result.exec_state.body_face_sources(&first).unwrap();
        let second_sources = result.exec_state.body_face_sources(&second).unwrap();
        let first_wall = first.value[0].face_id();
        let second_wall = second.value[0].face_id();
        let first_source = first_sources.sources(first_wall)[0];
        let second_source = second_sources.sources(second_wall)[0];

        assert_eq!(first_source.profile, first.sketch().unwrap().artifact_id);
        assert_eq!(second_source.profile, second.sketch().unwrap().artifact_id);
        assert_ne!(first_source.profile, second_source.profile);
        assert_eq!(first_source.operation_range, second_source.operation_range);
        assert_eq!(first_source.role, second_source.role);
        assert_ne!(first_source.occurrence, second_source.occurrence);
        let ExtrusionFaceRole::Wall { segment, source_range } = first_source.role else {
            panic!("expected a wall");
        };
        let original = profile.paths.iter().find(|path| path.get_id() == segment).unwrap();
        assert_eq!(source_range, original.get_base().geo_meta.metadata.source_range);

        assert_eq!(first_sources.faces(first_source), &[first_wall]);
        assert_eq!(second_sources.faces(second_source), &[second_wall]);
        assert!(second_sources.faces(first_source).is_empty());

        let cap = second.end_cap_id.unwrap();
        let cap_source = second_sources.sources(cap)[0];
        assert_eq!(cap_source.role, ExtrusionFaceRole::EndCap);
        assert_eq!(second_sources.faces(cap_source), &[cap]);

        let mut unknown_revision = (*first).clone();
        unknown_revision.value_id = Uuid::nil();
        assert!(result.exec_state.body_face_sources(&unknown_revision).is_none());

        let mut unknown_owner = (*first).clone();
        unknown_owner.id = Uuid::nil();
        assert!(result.exec_state.body_face_sources(&unknown_owner).is_none());
    }

    #[tokio::test]
    async fn two_region_curves_from_one_segment_share_a_wall_source() {
        let result = parse_execute(SHARED_SKETCH).await.unwrap();
        let KclValue::Solid { value: mut solid } = get_var(&result, "first") else {
            panic!("expected an extrusion");
        };

        // Model two clipped region curves with different IDs and distinct
        // faces. Both curves retain the source range of the original segment.
        let mut second_wall = solid.value[0].clone();
        let first_curve = second_wall.get_id();
        let first_face = second_wall.face_id();
        let second_curve = Uuid::from_u128(1);
        let second_face = Uuid::from_u128(2);
        let original_segment = Uuid::from_u128(3);
        second_wall.set_id(second_curve);
        second_wall.set_face_id(second_face);
        solid.value.push(second_wall);

        let mapping = HashMap::from([(first_curve, original_segment), (second_curve, original_segment)]);
        let mut store = TopologySources::default();
        store.record_extrusion(&solid, SourceRange::default(), Some(&mapping));
        let sources = store.body(solid.as_ref().into()).unwrap();
        let source = sources.sources(first_face)[0];
        assert!(matches!(source.role, ExtrusionFaceRole::Wall { segment, .. } if segment == original_segment));
        assert_eq!(sources.faces(source), &[first_face, second_face]);
        assert_eq!(sources.sources(second_face), &[source]);
    }
}
