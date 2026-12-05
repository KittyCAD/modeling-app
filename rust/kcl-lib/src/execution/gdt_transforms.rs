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

use indexmap::IndexMap;
use kcl_api::artifact::ArtifactPlaneInfo;
use kcl_api::artifact::ArtifactPoint3d;
use kittycad_modeling_cmds as kcmc;
use kittycad_modeling_cmds::shared::OriginType;
use kittycad_modeling_cmds::shared::TransformBy;
use nalgebra_glm as glm;
use uuid::Uuid;

use crate::execution::Artifact;
use crate::execution::ArtifactGraph;
use crate::execution::ArtifactId;

// The engine ignores rotation axes this short (Geometry::Constants::COARSE_EPSILON).
const MIN_AXIS_LENGTH_SQUARED: f64 = 1e-4;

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

impl GdtTransforms {
    pub(crate) fn add_annotation(&mut self, annotation_id: Uuid, owner_id: Uuid) {
        self.owners.insert(annotation_id, owner_id);
    }

    // The engine applies a transform's parts in this order, each to the object's
    // transform so far.
    pub(crate) fn apply(&mut self, command: &kcmc::SetObjectTransform) {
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
