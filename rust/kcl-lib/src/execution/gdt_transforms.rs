//! The engine moves a GD&T annotation with the object its target belongs to
//! (`Object::transform` and `Annotation::transformWithFeature` in the engine)
//! by transforming the annotation's frame plane. KCL records each annotation's
//! frame plane when the annotation is created, so without this, the local
//! renderer would draw annotations on a rotated or scaled solid in their
//! original orientation and size.
//!
//! When an annotation is created on a face or an edge, the solid that owns it
//! is recorded; for a distance, only when both ends are on the same solid,
//! like the engine. Every `SetObjectTransform` is then followed with the engine's
//! pivot rules (`engine/commands/object.cpp`), updating each solid's transform
//! and those of its annotations. The transforms are applied when the execution
//! result is built, so the cached artifact graph keeps the original planes and
//! reusing it never applies them twice.
//!
//! Limitations:
//! - Imported modules execute on a copy of the execution state that is
//!   dropped after the import, so annotations created in an imported file keep
//!   their original frame plane, even when the import or the main file moves
//!   the solid they're on.
//! - Annotations on an edge given by ID alone, such as from `getCommonEdge`,
//!   don't follow: the ID can't be traced to its solid here. Edges given by
//!   tag, or by side faces given by tag, do.
//! - A distance with ends on two solids keeps its frame plane, like the
//!   engine's. Its ends move with their solids, which KCL doesn't track; the
//!   local renderer measures them from the B-rep.
//! - Copies made by `clone` or by patterns don't follow their transforms.
//! - Absolute transforms (`set`) are ignored. KCL only sends relative ones.
//!
//! This is only needed until the local renderer draws annotations from the
//! engine's MBD export. To remove it, delete this file and the lines that name
//! `gdt_transforms`, `GdtTransforms` or `GdtEdgeOwners`, then the `owner`
//! fields in `std/gdt.rs` the compiler reports as unused.

use indexmap::IndexMap;
use kcl_api::artifact::ArtifactPlaneInfo;
use kcl_api::artifact::ArtifactPoint3d;
use kittycad_modeling_cmds as kcmc;
use kittycad_modeling_cmds::ModelingCmd;
use kittycad_modeling_cmds::shared::OriginType;
use kittycad_modeling_cmds::shared::TransformBy;
use nalgebra_glm as glm;
use uuid::Uuid;

use crate::ExecState;
use crate::execution::Artifact;
use crate::execution::ArtifactGraph;
use crate::execution::ArtifactId;
use crate::execution::Geometry;
use crate::execution::Solid;
use crate::execution::TagIdentifier;
use crate::modules::ModuleRepr;
use crate::std::Args;
use crate::std::edge::TagOrUuid;
use crate::std::edge::UnresolvedEdgeSpecifier;
use crate::std::fillet::EdgeReference;

// The engine ignores rotation axes this short (Geometry::Constants::COARSE_EPSILON).
const MIN_AXIS_LENGTH_SQUARED: f64 = 1e-7;

#[derive(Debug, Clone, Default)]
pub(crate) struct GdtTransforms {
    // Each object's transform since it was created. The engine rotates and
    // scales an object about its own origin by conjugating with this.
    objects: IndexMap<Uuid, glm::DMat4>,
    // The object each annotation moves with.
    owners: IndexMap<Uuid, Uuid>,
    // Each annotation's transform since it was created, once it has one.
    annotations: IndexMap<Uuid, glm::DMat4>,
}

// The solid each extruded sketch edge became part of, kept with each module's
// artifacts.
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct GdtEdgeOwners(IndexMap<Uuid, Uuid>);

impl GdtEdgeOwners {
    pub(crate) fn extend(&mut self, other: Self) {
        self.0.extend(other.0);
    }
}

// The engine moves an annotation with the object that owns its target.
pub(crate) fn add_annotation_owner(exec_state: &mut ExecState, annotation_id: Uuid, owner_id: Uuid) {
    exec_state.global.gdt_transforms.owners.insert(annotation_id, owner_id);
}

// The engine moves an annotation with the solid that owns its face. Uses the
// lookup that resolved the face: a tag saved before extrusion still has its
// sketch's info.
pub(crate) fn follow_face(exec_state: &mut ExecState, args: &Args, face: &TagIdentifier, annotation_id: Uuid) {
    if let Some(owner) = face_owner(exec_state, args, face) {
        add_annotation_owner(exec_state, annotation_id, owner);
    }
}

// The engine moves a distance's frame plane with its solid only when both ends
// are on it. With ends on two solids, only the moved end follows, which the
// B-rep the local renderer measures already shows.
pub(crate) fn follow_distance(
    exec_state: &mut ExecState,
    annotation_id: Uuid,
    from_owner: Option<Uuid>,
    to_owner: Option<Uuid>,
) {
    if let (Some(from_owner), Some(to_owner)) = (from_owner, to_owner)
        && from_owner == to_owner
    {
        add_annotation_owner(exec_state, annotation_id, from_owner);
    }
}

// The solid whose transforms move annotations on this face.
pub(crate) fn face_owner(exec_state: &mut ExecState, args: &Args, face: &TagIdentifier) -> Option<Uuid> {
    let info = args.get_tag_engine_info_check_surface(exec_state, face).ok()?;
    match info.geometry {
        Geometry::Solid(solid) => Some(solid.id),
        Geometry::Sketch(_) => None,
    }
}

// An edge given by ID alone can't be traced to its solid, so annotations on it
// keep the frame plane they were made with. A tag saved before extrusion still
// describes its sketch, so its solid is found by the edge's ID.
pub(crate) fn edge_owner(exec_state: &mut ExecState, args: &Args, edge: &EdgeReference) -> Option<Uuid> {
    let EdgeReference::Tag(tag) = edge else {
        return None;
    };
    let info = args.get_tag_engine_info(exec_state, tag).ok()?;
    match info.geometry {
        Geometry::Solid(solid) => Some(solid.id),
        Geometry::Sketch(_) => extruded_edge_owner(exec_state, info.id),
    }
}

// The solid of the first side face given by tag. Found before the specifier is
// resolved to face IDs.
pub(crate) fn specifier_owner(
    exec_state: &mut ExecState,
    args: &Args,
    specifier: &UnresolvedEdgeSpecifier,
) -> Option<Uuid> {
    specifier.side_faces.iter().find_map(|face| match face {
        TagOrUuid::Tag(tag) => face_owner(exec_state, args, tag),
        TagOrUuid::Uuid(_) => None,
    })
}

// An edge tag saved before extrusion still describes its sketch, so
// annotations on it find their solid by the edge's ID.
pub(crate) fn record_extruded_edges(exec_state: &mut ExecState, solid: &Solid) {
    for surface in &solid.value {
        exec_state
            .mod_local
            .artifacts
            .gdt_edge_owners
            .0
            .insert(surface.get_id(), solid.id);
    }
}

// The solid an extruded sketch edge became part of. Edges from the main
// module's earlier runs are in the root state when only new statements run,
// and edges extruded in imported modules are in their cached outcomes.
fn extruded_edge_owner(exec_state: &ExecState, edge_id: Uuid) -> Option<Uuid> {
    let imported = exec_state
        .global
        .module_infos
        .values()
        .filter_map(|info| match &info.repr {
            ModuleRepr::Kcl(_, Some(outcome)) => Some(&outcome.artifacts),
            _ => None,
        });
    [
        &exec_state.mod_local.artifacts,
        &exec_state.global.root_module_artifacts,
    ]
    .into_iter()
    .chain(imported)
    .find_map(|artifacts| artifacts.gdt_edge_owners.0.get(&edge_id).copied())
}

impl GdtTransforms {
    // Follows the transforms KCL sends to the engine.
    pub(crate) fn record_command(&mut self, command: &ModelingCmd) {
        if let ModelingCmd::SetObjectTransform(transform) = command {
            self.apply(transform);
        }
    }

    // The engine applies a transform's parts in this order, each to the object's
    // transform so far.
    fn apply(&mut self, command: &kcmc::SetObjectTransform) {
        for component in &command.transforms {
            if let Some(translate) = &component.translate {
                let offset = glm::vec3(translate.property.x.0, translate.property.y.0, translate.property.z.0);
                self.transform_object(command.object_id, translate, glm::translation(&offset), false);
            }
            if let Some(rotate) = &component.rotate_rpy {
                let rotation = rotation_rpy(rotate.property.x, rotate.property.y, rotate.property.z);
                self.transform_object(command.object_id, rotate, rotation, true);
            }
            if let Some(rotate) = &component.rotate_angle_axis {
                let axis = glm::vec3(rotate.property.x, rotate.property.y, rotate.property.z);
                if glm::length2(&axis) > MIN_AXIS_LENGTH_SQUARED {
                    let rotation = glm::rotation(rotate.property.w.to_radians(), &glm::normalize(&axis));
                    self.transform_object(command.object_id, rotate, rotation, true);
                }
            }
            if let Some(scale) = &component.scale {
                let factors = glm::vec3(scale.property.x, scale.property.y, scale.property.z);
                self.transform_object(command.object_id, scale, glm::scaling(&factors), false);
            }
        }
    }

    // Annotation definitions keep the frame plane from when they were created.
    // Returns the graph with those planes moved to where the engine draws them.
    pub(crate) fn apply_to_graph(&self, graph: ArtifactGraph) -> ArtifactGraph {
        if self.annotations.is_empty() {
            return graph;
        }
        let (mut map, item_count) = graph.into_parts();
        for (id, transform) in &self.annotations {
            if let Some(Artifact::GdtAnnotation(annotation)) = map.get_mut(&ArtifactId::new(*id))
                && let Some(definition) = annotation.definition.as_deref_mut()
            {
                definition.plane = transform_plane(&definition.plane, transform);
            }
        }
        ArtifactGraph::from_parts(map, item_count)
    }

    // The matrix the engine builds for one part (engine/commands/object.cpp).
    // Only rotations use a custom origin.
    fn transform_object<T>(&mut self, object_id: Uuid, by: &TransformBy<T>, mut matrix: glm::DMat4, rotation: bool) {
        // KCL only sends relative transforms. An absolute one replaces the
        // object's transform, which this can't follow.
        if by.set {
            return;
        }
        let current = self.objects.get(&object_id).copied().unwrap_or_else(glm::identity);
        match by.get_origin() {
            OriginType::Local => matrix = current * matrix * glm::inverse(&current),
            OriginType::Custom { origin } if rotation => {
                let origin = glm::vec3(origin.x, origin.y, origin.z);
                matrix = glm::translation(&origin) * matrix * glm::translation(&-origin);
            }
            _ => {}
        }
        self.objects.insert(object_id, matrix * current);
        for (annotation_id, owner_id) in &self.owners {
            if *owner_id == object_id {
                let annotation = self.annotations.entry(*annotation_id).or_insert_with(glm::identity);
                *annotation = matrix * *annotation;
            }
        }
    }
}

// glm::dquat(eulerAngles) with roll, pitch and yaw in degrees: rotations about
// X, then Y, then Z.
fn rotation_rpy(roll: f64, pitch: f64, yaw: f64) -> glm::DMat4 {
    let (sx, cx) = libm::sincos(roll.to_radians() * 0.5);
    let (sy, cy) = libm::sincos(pitch.to_radians() * 0.5);
    let (sz, cz) = libm::sincos(yaw.to_radians() * 0.5);
    glm::quat_to_mat4(&glm::quat(
        sx * cy * cz - cx * sy * sz,
        cx * sy * cz + sx * cy * sz,
        cx * cy * sz - sx * sy * cz,
        cx * cy * cz + sx * sy * sz,
    ))
}

// Utils::Plane::transform: the axes are not normalized again, so a scale also
// scales the offsets and text laid out along them.
fn transform_plane(plane: &ArtifactPlaneInfo, transform: &glm::DMat4) -> ArtifactPlaneInfo {
    let point = |p: &ArtifactPoint3d, w: f64| {
        let v = transform * glm::vec4(p.x, p.y, p.z, w);
        ArtifactPoint3d {
            x: v.x,
            y: v.y,
            z: v.z,
            units: p.units,
        }
    };
    ArtifactPlaneInfo {
        origin: point(&plane.origin, 1.0),
        x_axis: point(&plane.x_axis, 0.0),
        y_axis: point(&plane.y_axis, 0.0),
        z_axis: point(&plane.z_axis, 0.0),
    }
}

#[cfg(test)]
mod tests {
    use crate::execution::Artifact;
    use crate::execution::parse_execute_with_project_dir;

    // A block exported with an edge tag saved before its extrusion.
    const PART: &str = r#"@settings(defaultLengthUnit = mm, kclVersion = 3.0)

profile = sketch(on = XY) {
  line1 = line(start = [var 0mm, var 0mm], end = [var 100mm, var 0mm])
  line2 = line(start = [var 100mm, var 0mm], end = [var 100mm, var 40mm])
  line3 = line(start = [var 100mm, var 40mm], end = [var 0mm, var 40mm])
  line4 = line(start = [var 0mm, var 40mm], end = [var 0mm, var 0mm])
  coincident([line1.end, line2.start])
  coincident([line2.end, line3.start])
  coincident([line3.end, line4.start])
  coincident([line4.end, line1.start])
}
blockRegion = region(point = [50mm, 20mm], sketch = profile)
export savedEdge = blockRegion.tags.line1
export block = extrude(blockRegion, length = 20mm)
"#;

    // Both annotations made before the rotation turn with the block. The one
    // made after it keeps its plane.
    const ANNOTATIONS: &str = r#"
gdt::straightness(edges = [savedEdge], tolerance = 0.05mm, framePosition = [30, 40], framePlane = XZ)
gdt::straightness(edges = [block.sketch.tags.line1], tolerance = 0.1mm, framePosition = [30, 70], framePlane = XZ)
rotate(block, yaw = 90)
gdt::straightness(edges = [savedEdge], tolerance = 0.2mm, framePosition = [30, 100], framePlane = XZ)
"#;

    // The X axis of each annotation's frame plane, in code order.
    async fn frame_x_axes(main: &str, files: &[(&str, &str)]) -> Vec<[f64; 3]> {
        let project = tempfile::TempDir::with_prefix("gdt_transforms").unwrap();
        for (name, contents) in files {
            tokio::fs::write(project.path().join(name), contents).await.unwrap();
        }
        let result = parse_execute_with_project_dir(main, Some(crate::TypedPath(project.path().into())))
            .await
            .unwrap();
        let outcome = result
            .exec_state
            .into_exec_outcome(result.mem_env, &result.exec_ctxt)
            .await
            .unwrap();
        let mut annotations: Vec<_> = outcome
            .artifact_graph
            .values()
            .filter_map(|artifact| match artifact {
                Artifact::GdtAnnotation(annotation) => Some(annotation),
                _ => None,
            })
            .collect();
        annotations.sort_by_key(|annotation| annotation.code_ref.range.start());
        annotations
            .iter()
            .map(|annotation| {
                let x = &annotation.definition.as_ref().unwrap().plane.x_axis;
                [x.x, x.y, x.z].map(|v| (v * 100.0).round() / 100.0)
            })
            .collect()
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn saved_edge_tags_follow_their_solid() {
        let expected = vec![[0.0, 1.0, 0.0], [0.0, 1.0, 0.0], [1.0, 0.0, 0.0]];

        let one_file = PART.replace("export ", "") + ANNOTATIONS;
        assert_eq!(frame_x_axes(&one_file, &[]).await, expected);

        let imported = format!(
            "@settings(defaultLengthUnit = mm, kclVersion = 3.0)\nimport block, savedEdge from \"part.kcl\"\n{ANNOTATIONS}"
        );
        assert_eq!(frame_x_axes(&imported, &[("part.kcl", PART)]).await, expected);
    }
}
