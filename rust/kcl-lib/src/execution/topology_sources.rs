//! Construction sources captured while a body is being created.

use std::collections::HashMap;
use std::collections::HashSet;
use std::sync::Arc;

use indexmap::IndexMap;
use indexmap::IndexSet;
use kittycad_modeling_cmds::shared::EntityType;
use kittycad_modeling_cmds::websocket::ChangeReport;
use kittycad_modeling_cmds::websocket::TopologyChange;
use kittycad_modeling_cmds::websocket::TopologyEntity;
use uuid::Uuid;

use super::ArtifactId;
use super::ExtrudeSurface;
use super::FaceParentSolid;
use super::Point3d;
use super::Solid;
use super::kcl_value::OperationTagTarget;
use crate::SourceRange;

/// An Engine UUID can outlive the KCL value that describes its topology.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) struct BodyRevision {
    pub(super) owner: Uuid,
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

impl From<&FaceParentSolid> for BodyRevision {
    fn from(parent: &FaceParentSolid) -> Self {
        Self {
            owner: parent.solid_id,
            revision: parent.value_id,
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
pub(crate) enum SweepKind {
    Extrude,
    Revolve,
    Sweep,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) struct ExtrusionFaceSource {
    pub occurrence: ArtifactId,
    pub copy_occurrence: Option<Uuid>,
    pub kind: SweepKind,
    pub operation_range: SourceRange,
    /// The region or sketch occurrence before extrusion.
    pub profile: ArtifactId,
    pub role: ExtrusionFaceRole,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) enum GeneratedFaceKind {
    Chamfer,
    Fillet,
    ShellInner,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) enum GeneratedFrom {
    Edge { owner: Uuid, id: Uuid },
    Face { owner: Uuid, id: Uuid },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) struct GeneratedFaceSource {
    pub occurrence: ArtifactId,
    pub copy_occurrence: Option<Uuid>,
    pub kind: GeneratedFaceKind,
    pub operation_range: SourceRange,
    pub source: GeneratedFrom,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
enum FaceSource {
    Sweep(ExtrusionFaceSource),
    Generated(GeneratedFaceSource),
}

impl FaceSource {
    fn for_copy(self, owner: Uuid) -> Self {
        // Preserve distinct parents when several prior occurrences were merged
        // into the same body before copying it.
        let copied =
            |previous: Option<Uuid>| Some(previous.map_or(owner, |previous| Uuid::new_v5(&owner, previous.as_bytes())));
        match self {
            Self::Sweep(mut source) => {
                source.copy_occurrence = copied(source.copy_occurrence);
                Self::Sweep(source)
            }
            Self::Generated(mut source) => {
                source.copy_occurrence = copied(source.copy_occurrence);
                Self::Generated(source)
            }
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct BodyFaceSources {
    faces_by_source: IndexMap<FaceSource, Vec<Uuid>>,
    sources_by_face: IndexMap<Uuid, Vec<ExtrusionFaceSource>>,
}

impl BodyFaceSources {
    fn record(&mut self, face: Uuid, source: ExtrusionFaceSource) {
        self.record_source(face, FaceSource::Sweep(source));
    }

    fn record_source(&mut self, face: Uuid, source: FaceSource) {
        let faces = self.faces_by_source.entry(source).or_default();
        if !faces.contains(&face) {
            faces.push(face);
            if let FaceSource::Sweep(source) = source {
                self.sources_by_face.entry(face).or_default().push(source);
            }
        }
    }

    pub(crate) fn iter(&self) -> impl Iterator<Item = (&ExtrusionFaceSource, &[Uuid])> {
        self.faces_by_source.iter().filter_map(|(source, faces)| {
            let FaceSource::Sweep(source) = source else { return None };
            Some((source, faces.as_slice()))
        })
    }

    pub(crate) fn generated_faces(&self) -> impl Iterator<Item = (&GeneratedFaceSource, &[Uuid])> {
        self.faces_by_source.iter().filter_map(|(source, faces)| {
            let FaceSource::Generated(source) = source else {
                return None;
            };
            Some((source, faces.as_slice()))
        })
    }

    pub(crate) fn shell_inner_faces(&self, outer_faces: &IndexSet<OwnedFace>) -> IndexSet<Uuid> {
        self.generated_faces()
            .filter(|(source, _)| {
                source.kind == GeneratedFaceKind::ShellInner
                    && matches!(source.source, GeneratedFrom::Face { owner, id } if outer_faces.contains(&(owner, id)))
            })
            .flat_map(|(_, faces)| faces.iter().copied())
            .collect()
    }

    pub(crate) fn taggable_operations(&self) -> impl Iterator<Item = OperationTagTarget> + '_ {
        self.faces_by_source
            .keys()
            .flat_map(|source| match source {
                FaceSource::Sweep(source) => [source.profile, source.occurrence].map(|operation| {
                    Some(OperationTagTarget {
                        operation,
                        copy_occurrence: source.copy_occurrence,
                    })
                }),
                FaceSource::Generated(source) => [
                    Some(OperationTagTarget {
                        operation: source.occurrence,
                        copy_occurrence: source.copy_occurrence,
                    }),
                    None,
                ],
            })
            .flatten()
    }

    pub(crate) fn live_wall_profiles(&self) -> indexmap::IndexSet<ArtifactId> {
        self.iter()
            .filter(|(source, faces)| !faces.is_empty() && matches!(source.role, ExtrusionFaceRole::Wall { .. }))
            .map(|(source, _)| source.profile)
            .collect()
    }

    pub(crate) fn live_sweeps(&self, kind: SweepKind) -> indexmap::IndexSet<ArtifactId> {
        self.iter()
            .filter(|(source, faces)| source.kind == kind && !faces.is_empty())
            .map(|(source, _)| source.occurrence)
            .collect()
    }

    pub(crate) fn wall_faces(
        &self,
        profile: ArtifactId,
        segment: Option<Uuid>,
        copy_occurrence: Option<Uuid>,
    ) -> impl Iterator<Item = Uuid> + '_ {
        self.iter()
            .filter(move |(source, _)| {
                source.profile == profile
                    && copy_occurrence.is_none_or(|copy| source.copy_occurrence == Some(copy))
                    && matches!(source.role, ExtrusionFaceRole::Wall { segment: id, .. } if segment.is_none_or(|segment| segment == id))
            })
            .flat_map(|(_, faces)| faces.iter().copied())
    }

    #[allow(dead_code)]
    pub(crate) fn faces(&self, source: ExtrusionFaceSource) -> Option<&[Uuid]> {
        self.faces_by_source.get(&FaceSource::Sweep(source)).map(Vec::as_slice)
    }

    #[allow(dead_code)]
    pub(crate) fn sources(&self, face: Uuid) -> &[ExtrusionFaceSource] {
        self.sources_by_face.get(&face).map_or(&[], Vec::as_slice)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum BodySources {
    Known(Arc<BodyFaceSources>),
    Consumed(Arc<[OperationTagTarget]>),
    Unavailable,
}

impl BodySources {
    pub(super) fn known(&self) -> Option<&BodyFaceSources> {
        match self {
            Self::Known(body) => Some(body),
            Self::Consumed(_) | Self::Unavailable => None,
        }
    }
}

type OwnedFace = (Uuid, Uuid);

fn owned_face(face: &TopologyEntity) -> Option<OwnedFace> {
    if face.entity_type != EntityType::Face {
        return None;
    }
    Some((face.owner?, face.id))
}

/// Apply a Boolean face-identity report. No output is published
/// if the report cannot account for a known input face.
pub(super) fn boolean_face_sources(
    report: &ChangeReport,
    inputs: &[(Uuid, &BodyFaceSources)],
    output_owners: &[Uuid],
) -> Option<IndexMap<Uuid, BodyFaceSources>> {
    remap_face_sources(report, inputs, output_owners, None)
}

pub(super) fn generated_face_sources(
    report: &ChangeReport,
    owner: Uuid,
    input: &BodyFaceSources,
    occurrence: ArtifactId,
    kind: GeneratedFaceKind,
    operation_range: SourceRange,
) -> Option<BodyFaceSources> {
    remap_face_sources(
        report,
        &[(owner, input)],
        &[owner],
        Some((owner, occurrence, kind, operation_range)),
    )?
    .shift_remove(&owner)
}

fn remap_face_sources(
    report: &ChangeReport,
    inputs: &[(Uuid, &BodyFaceSources)],
    output_owners: &[Uuid],
    generating_operation: Option<(Uuid, ArtifactId, GeneratedFaceKind, SourceRange)>,
) -> Option<IndexMap<Uuid, BodyFaceSources>> {
    let mut successors: HashMap<OwnedFace, Vec<OwnedFace>> = HashMap::new();
    let mut generated = IndexMap::new();
    for change in &report.changes {
        if let TopologyChange::Generated { sources, output } = change {
            let (owner, occurrence, kind, operation_range) = generating_operation?;
            let [source] = sources.as_slice() else { return None };
            let (output_owner, output) = owned_face(output)?;
            if source.owner != Some(owner) || output_owner != owner || source.id == output {
                return None;
            }
            let source = match (kind, source.entity_type) {
                (GeneratedFaceKind::Chamfer | GeneratedFaceKind::Fillet, EntityType::Edge) => {
                    GeneratedFrom::Edge { owner, id: source.id }
                }
                (GeneratedFaceKind::ShellInner, EntityType::Face) => GeneratedFrom::Face { owner, id: source.id },
                _ => return None,
            };
            let source = GeneratedFaceSource {
                occurrence,
                copy_occurrence: None,
                kind,
                operation_range,
                source,
            };
            if generated.insert((owner, output), source).is_some() {
                return None;
            }
            continue;
        }
        let (change_inputs, change_outputs) = match change {
            TopologyChange::Split { input, outputs } if outputs.len() > 1 => {
                (std::slice::from_ref(input), outputs.as_slice())
            }
            TopologyChange::Merged { inputs, output } if inputs.len() > 1 => {
                (inputs.as_slice(), std::slice::from_ref(output))
            }
            TopologyChange::Modified { input, output } => (std::slice::from_ref(input), std::slice::from_ref(output)),
            TopologyChange::Removed { input } => (std::slice::from_ref(input), &[][..]),
            _ => return None,
        };
        let outputs: Vec<_> = change_outputs.iter().map(owned_face).collect::<Option<_>>()?;
        let (last, others) = change_inputs.split_last()?;
        for input in others {
            if successors.insert(owned_face(input)?, outputs.clone()).is_some() {
                return None;
            }
        }
        if successors.insert(owned_face(last)?, outputs).is_some() {
            return None;
        }
    }
    for mov in &report.face_owner_moves {
        for &id in &mov.face_ids {
            if successors
                .insert((mov.from_owner, id), vec![(mov.to_owner, id)])
                .is_some()
            {
                return None;
            }
        }
    }

    let mut bodies: IndexMap<_, _> = output_owners
        .iter()
        .map(|&owner| (owner, BodyFaceSources::default()))
        .collect();
    for &(owner, input) in inputs {
        for (&source, faces) in &input.faces_by_source {
            for body in bodies.values_mut() {
                body.faces_by_source.entry(source).or_default();
            }
            for &face in faces {
                let input_face = (owner, face);
                // Omitted records are unchanged within the reporting scope.
                let outputs = successors
                    .get(&input_face)
                    .map_or(std::slice::from_ref(&input_face), Vec::as_slice);
                for &(output_owner, output_face) in outputs {
                    if generated.contains_key(&(output_owner, output_face)) {
                        return None;
                    }
                    let body = bodies.get_mut(&output_owner)?;
                    body.record_source(output_face, source);

                    // Keep captured references to the original outer wall and let
                    // its live descendants on this body name the same inner wall.
                    if let FaceSource::Generated(shell) = source
                        && shell.kind == GeneratedFaceKind::ShellInner
                        && let GeneratedFrom::Face {
                            owner: outer_owner,
                            id: outer,
                        } = shell.source
                        && outer_owner == owner
                        && let Some(outer_outputs) = successors.get(&(outer_owner, outer))
                    {
                        for &(alias_owner, alias) in outer_outputs {
                            if alias_owner == output_owner {
                                body.record_source(
                                    output_face,
                                    FaceSource::Generated(GeneratedFaceSource {
                                        source: GeneratedFrom::Face {
                                            owner: alias_owner,
                                            id: alias,
                                        },
                                        ..shell
                                    }),
                                );
                            }
                        }
                    }
                }
            }
        }
    }
    for ((owner, face), source) in generated {
        bodies
            .get_mut(&owner)?
            .record_source(face, FaceSource::Generated(source));
    }
    Some(bodies)
}

/// Apply a copy report without changing the input revision.
pub(super) fn copied_face_sources(
    report: &ChangeReport,
    input_owner: Uuid,
    input_sources: &BodyFaceSources,
    output_owners: &[Uuid],
) -> Option<IndexMap<Uuid, BodyFaceSources>> {
    if !report.face_owner_moves.is_empty() {
        return None;
    }
    let mut face_copies: HashMap<_, HashMap<_, _>> =
        output_owners.iter().map(|&owner| (owner, HashMap::new())).collect();
    let mut body_copies = HashSet::new();
    let mut copied_face_ids = HashSet::new();
    for change in &report.changes {
        let TopologyChange::Copied { input, output } = change else {
            return None;
        };
        if input.entity_type != output.entity_type || input.id == output.id {
            return None;
        }
        match input.entity_type {
            EntityType::Solid3D => {
                if input.id != input_owner
                    || input.owner.is_some()
                    || output.owner.is_some()
                    || !face_copies.contains_key(&output.id)
                    || !body_copies.insert(output.id)
                {
                    return None;
                }
            }
            EntityType::Face | EntityType::Edge => {
                if input.owner != Some(input_owner) {
                    return None;
                }
                let by_face = face_copies.get_mut(&output.owner?)?;
                if input.entity_type == EntityType::Face
                    && (!copied_face_ids.insert(output.id) || by_face.insert(input.id, output.id).is_some())
                {
                    return None;
                }
            }
            _ => return None,
        }
    }
    if body_copies.len() != output_owners.len() {
        return None;
    }

    output_owners
        .iter()
        .map(|&owner| {
            let faces = &face_copies[&owner];
            let mut output = BodyFaceSources::default();
            for (&source, input_faces) in &input_sources.faces_by_source {
                let source = source.for_copy(owner);
                output.faces_by_source.entry(source).or_default();
                for face in input_faces {
                    let copied_face = *faces.get(face)?;
                    output.record_source(copied_face, source);
                    // The original outside face can still name the copied inside
                    // wall. Also allow a query using the copy's own outside face.
                    if let FaceSource::Generated(shell) = source
                        && shell.kind == GeneratedFaceKind::ShellInner
                        && let GeneratedFrom::Face { owner: outer_owner, id } = shell.source
                        && outer_owner == input_owner
                        && let Some(&outer_copy) = faces.get(&id)
                    {
                        output.record_source(
                            copied_face,
                            FaceSource::Generated(GeneratedFaceSource {
                                source: GeneratedFrom::Face { owner, id: outer_copy },
                                ..shell
                            }),
                        );
                    }
                }
            }
            Some((owner, output))
        })
        .collect()
}

#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct TopologySources {
    bodies: imbl::HashMap<BodyRevision, BodySources>,
    region_segments: imbl::HashMap<ArtifactId, Arc<HashMap<Uuid, Uuid>>>,
    operation_tags: imbl::HashMap<ArtifactId, String>,
    sweep_reference_axes: imbl::HashMap<ArtifactId, [Point3d; 2]>,
    output_names: imbl::HashMap<BodyRevision, imbl::HashSet<String>>,
}

impl TopologySources {
    pub(super) fn sweep_reference_axes(&self, occurrence: ArtifactId) -> Option<[Point3d; 2]> {
        self.sweep_reference_axes.get(&occurrence).copied()
    }

    pub(super) fn record_output_name(&mut self, body: BodyRevision, name: String) {
        self.output_names.entry(body).or_default().insert(name);
    }

    pub(super) fn has_output_name(&self, body: BodyRevision, name: &str) -> bool {
        self.output_names.get(&body).is_some_and(|names| names.contains(name))
    }

    pub(super) fn record_operation_tag(&mut self, operation: ArtifactId, name: String) {
        self.operation_tags.insert(operation, name);
    }

    pub(super) fn operation_tag(&self, operation: ArtifactId) -> Option<&str> {
        self.operation_tags.get(&operation).map(String::as_str)
    }

    pub(crate) fn record_region(&mut self, region: ArtifactId, segments: HashMap<Uuid, Uuid>) {
        self.region_segments.insert(region, Arc::new(segments));
    }

    pub(crate) fn region_segments(&self, region: ArtifactId) -> Option<Arc<HashMap<Uuid, Uuid>>> {
        self.region_segments.get(&region).cloned()
    }

    pub(crate) fn record_sweep(
        &mut self,
        solid: &Solid,
        kind: SweepKind,
        operation_range: SourceRange,
        region_segments: Option<&HashMap<Uuid, Uuid>>,
        mut body: BodyFaceSources,
    ) {
        let Some(profile) = solid.sketch() else {
            return;
        };
        self.sweep_reference_axes
            .insert(solid.artifact_id, [profile.on.x_axis(), profile.on.y_axis()]);
        let source = |role| ExtrusionFaceSource {
            occurrence: solid.artifact_id,
            copy_occurrence: None,
            kind,
            operation_range,
            profile: profile.artifact_id,
            role,
        };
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
        self.publish_body(solid.into(), body);
    }

    pub(super) fn publish_body(&mut self, revision: BodyRevision, sources: BodyFaceSources) {
        self.bodies.insert(revision, BodySources::Known(Arc::new(sources)));
    }

    pub(super) fn consume(&mut self, revision: BodyRevision, tags: Vec<OperationTagTarget>) {
        self.bodies.insert(revision, BodySources::Consumed(tags.into()));
    }

    pub(super) fn invalidate(&mut self, revision: BodyRevision) {
        if !matches!(self.bodies.get(&revision), Some(BodySources::Consumed(_))) {
            self.bodies.insert(revision, BodySources::Unavailable);
        }
    }

    pub(super) fn revisions(&self, owner: Uuid) -> impl Iterator<Item = BodyRevision> + '_ {
        self.bodies
            .keys()
            .copied()
            .filter(move |revision| revision.owner == owner)
    }

    pub(super) fn body(&self, revision: BodyRevision) -> Option<&BodySources> {
        self.bodies.get(&revision)
    }

    pub(crate) fn extend(&mut self, other: Self) {
        self.bodies.extend(other.bodies);
        self.region_segments.extend(other.region_segments);
        self.operation_tags.extend(other.operation_tags);
        self.sweep_reference_axes.extend(other.sweep_reference_axes);
        self.output_names.extend(other.output_names);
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

        assert_eq!(first_sources.faces(first_source), Some([first_wall].as_slice()));
        assert_eq!(second_sources.faces(second_source), Some([second_wall].as_slice()));
        assert_eq!(second_sources.faces(first_source), None);

        let cap = second.end_cap_id.unwrap();
        let cap_source = second_sources.sources(cap)[0];
        assert_eq!(cap_source.role, ExtrusionFaceRole::EndCap);
        assert_eq!(second_sources.faces(cap_source), Some([cap].as_slice()));

        let mut unknown_revision = (*first).clone();
        unknown_revision.value_id = Uuid::nil();
        assert!(result.exec_state.body_face_sources(&unknown_revision).is_none());

        let mut unknown_owner = (*first).clone();
        unknown_owner.id = Uuid::nil();
        assert!(result.exec_state.body_face_sources(&unknown_owner).is_none());
    }

    fn face(owner: Uuid, id: Uuid) -> TopologyEntity {
        TopologyEntity {
            id,
            owner: Some(owner),
            entity_type: EntityType::Face,
        }
    }

    #[test]
    fn subtraction_follows_descendants_across_owners_and_successive_cuts() {
        let id = Uuid::from_u128;
        let (base, tool, first_result, second_result, right) = (id(1), id(2), id(3), id(4), id(5));
        let source = |occurrence| ExtrusionFaceSource {
            occurrence: id(occurrence).into(),
            copy_occurrence: None,
            kind: SweepKind::Extrude,
            operation_range: SourceRange::default(),
            profile: id(occurrence + 20).into(),
            role: ExtrusionFaceRole::EndCap,
        };
        let (wall, deleted, tool_wall) = (source(10), source(11), source(12));
        let mut base_sources = BodyFaceSources::default();
        base_sources.record(id(100), wall);
        base_sources.record(id(101), deleted);
        let mut tool_sources = BodyFaceSources::default();
        tool_sources.record(id(102), tool_wall);
        let cut = ChangeReport {
            visibility_changes: vec![],
            extrusion: None,
            changes: vec![
                TopologyChange::Split {
                    input: face(base, id(100)),
                    outputs: vec![face(first_result, id(100)), face(first_result, id(103))],
                },
                TopologyChange::Removed {
                    input: face(base, id(101)),
                },
            ],
            face_owner_moves: vec![kittycad_modeling_cmds::websocket::FaceOwnerMove {
                from_owner: tool,
                to_owner: first_result,
                face_ids: vec![id(102)],
            }],
        };
        let result =
            boolean_face_sources(&cut, &[(base, &base_sources), (tool, &tool_sources)], &[first_result]).unwrap();
        let first = &result[&first_result];
        assert_eq!(first.faces(wall), Some([id(100), id(103)].as_slice()));
        assert_eq!(first.faces(deleted), Some([].as_slice()));
        assert_eq!(first.faces(tool_wall), Some([id(102)].as_slice()));
        assert_eq!(first.sources(id(102)), &[tool_wall]);
        assert_eq!(first.faces(source(13)), None);

        let split_again = ChangeReport {
            visibility_changes: vec![],
            extrusion: None,
            changes: vec![TopologyChange::Split {
                input: face(first_result, id(103)),
                outputs: vec![face(second_result, id(104)), face(right, id(105))],
            }],
            face_owner_moves: vec![kittycad_modeling_cmds::websocket::FaceOwnerMove {
                from_owner: first_result,
                to_owner: second_result,
                face_ids: vec![id(100), id(102)],
            }],
        };
        let result = boolean_face_sources(&split_again, &[(first_result, first)], &[second_result, right]).unwrap();
        let left = &result[&second_result];
        let right = &result[&right];
        assert_eq!(left.faces(wall), Some([id(100), id(104)].as_slice()));
        assert_eq!(right.faces(wall), Some([id(105)].as_slice()));
        assert_eq!(right.sources(id(105)), &[wall]);
        assert_eq!(left.faces(deleted), Some([].as_slice()));
        assert_eq!(right.faces(tool_wall), Some([].as_slice()));
        assert!(left.sources(id(103)).is_empty());

        let empty = ChangeReport {
            visibility_changes: vec![],
            extrusion: None,
            changes: vec![],
            face_owner_moves: vec![],
        };
        assert_eq!(
            boolean_face_sources(&empty, &[(second_result, left)], &[second_result]).unwrap()[&second_result],
            *left
        );
        assert!(boolean_face_sources(&empty, &[(second_result, left)], &[id(6)]).is_none());
    }

    #[tokio::test]
    async fn missing_report_or_input_sources_leave_body_sources_unavailable() {
        let program = format!("{SHARED_SKETCH}\nhollowed = hollow(first, thickness = 0.5mm)\n");
        let mut result = parse_execute(&program).await.unwrap();
        let KclValue::Solid { value: first } = get_var(&result, "first") else {
            panic!("expected first extrusion");
        };
        let KclValue::Solid { value: second } = get_var(&result, "second") else {
            panic!("expected second extrusion");
        };
        let KclValue::Solid { value: hollowed } = get_var(&result, "hollowed") else {
            panic!("expected hollowed extrusion");
        };
        assert_eq!(first.id, hollowed.id);
        assert!(result.exec_state.body_face_sources(&first).is_none());
        assert!(result.exec_state.body_face_sources(&hollowed).is_none());
        let second_sources = result.exec_state.body_face_sources(&second).unwrap();
        let cap = second.end_cap_id.unwrap();
        let cap_source = second_sources.sources(cap)[0];
        let cap_replacement = Uuid::new_v4();
        let mut output = (*second).clone();
        output.id = Uuid::new_v4();
        output.value_id = Uuid::new_v4();
        let report = ChangeReport {
            visibility_changes: vec![],
            extrusion: None,
            changes: vec![TopologyChange::Modified {
                input: face(second.id, cap),
                output: face(output.id, cap_replacement),
            }],
            face_owner_moves: vec![kittycad_modeling_cmds::websocket::FaceOwnerMove {
                from_owner: second.id,
                to_owner: output.id,
                face_ids: second_sources
                    .sources_by_face
                    .keys()
                    .copied()
                    .filter(|&id| id != cap)
                    .collect(),
            }],
        };
        result.exec_state.apply_boolean_face_report(
            std::slice::from_ref(second.as_ref()),
            std::slice::from_ref(&output),
            Some(&report),
        );
        assert!(result.exec_state.body_face_sources(&second).is_none());
        assert_eq!(
            result.exec_state.body_face_sources(&output).unwrap().faces(cap_source),
            Some([cap_replacement].as_slice()),
        );

        let mut after_partial_cut = output.clone();
        after_partial_cut.value_id = Uuid::new_v4();
        let mut partial = result.exec_state.clone();
        partial.apply_boolean_face_report(
            &[output.clone(), *hollowed],
            std::slice::from_ref(&after_partial_cut),
            Some(&ChangeReport {
                extrusion: None,
                visibility_changes: vec![],
                changes: vec![],
                face_owner_moves: vec![],
            }),
        );
        assert!(partial.body_face_sources(&output).is_none());
        assert!(partial.body_face_sources(&after_partial_cut).is_none());

        let mut after_unreported_cut = output.clone();
        after_unreported_cut.value_id = Uuid::new_v4();
        result.exec_state.apply_boolean_face_report(
            std::slice::from_ref(&output),
            std::slice::from_ref(&after_unreported_cut),
            None,
        );
        assert!(result.exec_state.body_face_sources(&output).is_none());
        assert!(result.exec_state.body_face_sources(&after_unreported_cut).is_none());
    }

    #[tokio::test]
    async fn unreported_edge_cuts_invalidate_in_place_body_sources() {
        let fixture = include_str!("topology_sources/two_cut.kcl");
        let (base_only, _) = fixture.split_once("toolSketch").unwrap();
        let base_only = base_only.replace("length = 10mm)", "length = 10mm, tagEnd = $top)");
        let edge = "edge = getCommonEdge(faces = [baseRegion.tags.side0, top])";
        for cut in [
            "fillet(base, tags = [edge], radius = 1mm)",
            "chamfer(base, tags = [edge], length = 1mm)",
        ] {
            let result = parse_execute(&format!("{base_only}\n{edge}\ncut = {cut}"))
                .await
                .unwrap();
            let base = result.variable("base");
            let base = base.as_solid().unwrap();
            let output = result.variable("cut");
            let output = output.as_solid().unwrap();
            assert_eq!(base.id, output.id);
            assert!(result.exec_state.body_face_sources(base).is_none(), "{cut}");
            assert!(result.exec_state.body_face_sources(output).is_none(), "{cut}");
        }
    }

    #[tokio::test]
    async fn face_extrusion_only_invalidates_topology_when_it_merges() {
        let fixture = r#"@settings(kclVersion = 3.0, defaultLengthUnit = mm)
profile = sketch(on = XY) {
  outer = circle(start = [5mm, 0mm], center = [0mm, 0mm])
}
base = extrude(region(segments = [profile.outer]), length = 4mm, method = NEW)
boss = sketch(on = faceOf(base, face = END)) {
  inner = circle(start = [2mm, 0mm], center = [0mm, 0mm])
}
bossRegion = region(segments = [boss.inner])
"#;
        for (method, merges) in [("NEW", false), ("MERGE", true)] {
            let result = parse_execute(&format!(
                "{fixture}output = extrude(bossRegion, length = 2mm, method = {method})"
            ))
            .await
            .unwrap();
            let base = result.variable("base");
            let output = result.variable("output");
            let base = base.as_solid().unwrap();
            let output = output.as_solid().unwrap();

            assert_eq!(base.id == output.id, merges);
            assert_eq!(result.exec_state.body_face_sources(base).is_none(), merges);
            assert_eq!(result.exec_state.body_face_sources(output).is_none(), merges);
        }
    }

    #[tokio::test]
    async fn unreported_boolean_replacements_retire_only_consumed_inputs() {
        for (operation, keeps_tool) in [
            ("union([first, second])", false),
            ("intersect([first, second])", false),
            ("split([first], tools = [second])", false),
            ("split([first], tools = [second], keepTools = true)", true),
        ] {
            let result = parse_execute(&format!("{SHARED_SKETCH}\noutput = {operation}"))
                .await
                .unwrap();
            let input = get_var(&result, "first");
            let tool = get_var(&result, "second");
            assert_eq!(
                result.exec_state.body_topology(input.as_solid().unwrap()),
                Some(&BodySources::Unavailable)
            );
            assert_eq!(
                result.exec_state.body_face_sources(tool.as_solid().unwrap()).is_some(),
                keeps_tool
            );
            for output in get_var(&result, "output").into_array() {
                assert_eq!(
                    result.exec_state.body_topology(output.as_solid().unwrap()),
                    Some(&BodySources::Unavailable)
                );
            }
        }
    }

    #[tokio::test]
    async fn deleting_invalidates_topology_and_hiding_preserves_it() {
        for operation in ["deleteFace(first, faceIndices = [0])", "delete(first)"] {
            let result = parse_execute(&format!("{SHARED_SKETCH}\nhide(second)\n{operation}"))
                .await
                .unwrap();
            let first = get_var(&result, "first");
            let second = get_var(&result, "second");
            assert_eq!(
                result.exec_state.body_topology(first.as_solid().unwrap()),
                Some(&BodySources::Unavailable)
            );
            assert!(
                result
                    .exec_state
                    .body_face_sources(second.as_solid().unwrap())
                    .is_some()
            );
        }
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
        store.record_sweep(
            &solid,
            SweepKind::Extrude,
            SourceRange::default(),
            Some(&mapping),
            BodyFaceSources::default(),
        );
        let sources = store.body(solid.as_ref().into()).unwrap().known().unwrap();
        let source = sources.sources(first_face)[0];
        assert!(matches!(source.role, ExtrusionFaceRole::Wall { segment, .. } if segment == original_segment));
        assert_eq!(sources.faces(source), Some([first_face, second_face].as_slice()));
        assert_eq!(sources.sources(second_face), &[source]);
    }
}

#[cfg(all(test, not(target_arch = "wasm32")))]
mod live_subtraction;
