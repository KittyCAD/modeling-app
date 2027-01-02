use indexmap::IndexMap;
use kcl_error::ModuleId;
use kcl_error::SourceRange;
use parse_display::Display;
use parse_display::FromStr;
use schemars::JsonSchema;
use serde::Deserialize;
use serde::Serialize;
use serde::ser::SerializeSeq;
use uuid::Uuid;

use crate::ArtifactId;
use crate::NodePath;
use crate::ObjectId;
use crate::UnitLength;

pub type DummyPathToNode = Vec<()>;

fn serialize_dummy_path_to_node<S>(_path_to_node: &DummyPathToNode, serializer: S) -> Result<S::Ok, S::Error>
where
    S: serde::Serializer,
{
    let seq = serializer.serialize_seq(Some(0))?;
    seq.end()
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, JsonSchema, PartialEq, Eq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub struct CodeRef {
    pub range: SourceRange,
    pub node_path: NodePath,
    // TODO: We should implement this in Rust.
    #[serde(default, serialize_with = "serialize_dummy_path_to_node")]
    #[ts(type = "Array<[string | number, string]>")]
    pub path_to_node: DummyPathToNode,
}

impl CodeRef {
    pub fn placeholder(range: SourceRange) -> Self {
        Self {
            range,
            node_path: Default::default(),
            path_to_node: Vec::new(),
        }
    }
}

#[derive(Debug, Hash, Eq, Copy, Clone, Deserialize, Serialize, JsonSchema, PartialEq, ts_rs::TS, Display, FromStr)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum PlaneName {
    /// The XY plane.
    #[display("XY")]
    Xy,
    /// The opposite side of the XY plane.
    #[display("-XY")]
    NegXy,
    /// The XZ plane.
    #[display("XZ")]
    Xz,
    /// The opposite side of the XZ plane.
    #[display("-XZ")]
    NegXz,
    /// The YZ plane.
    #[display("YZ")]
    Yz,
    /// The opposite side of the YZ plane.
    #[display("-YZ")]
    NegYz,
}

/// API-owned point data used by artifact payloads so the wire model does not
/// depend on kcl-lib's execution geometry types.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, JsonSchema, PartialEq, Default, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
pub struct ArtifactPoint3d {
    pub x: f64,
    pub y: f64,
    pub z: f64,
    pub units: Option<UnitLength>,
}

/// API-owned plane data used by artifacts. It mirrors kcl-lib's evaluated
/// plane JSON shape while keeping kcl-api independent of execution internals.
#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub struct ArtifactPlaneInfo {
    pub origin: ArtifactPoint3d,
    pub x_axis: ArtifactPoint3d,
    pub y_axis: ArtifactPoint3d,
    pub z_axis: ArtifactPoint3d,
}

/// API-owned RGBA color with channels from 0 to 1, equivalent to the engine
/// color, avoiding a kcl-api dependency on kittycad-modeling-cmds.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
pub struct ArtifactColor {
    pub r: f32,
    pub g: f32,
    pub b: f32,
    pub a: f32,
}

/// API-owned sweep method equivalent to the engine extrusion method, avoiding
/// a kcl-api dependency on kittycad-modeling-cmds.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, JsonSchema, PartialEq, Eq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "snake_case")]
pub enum ArtifactSweepMethod {
    New,
    Merge,
}

/// API-owned camera orientation used by named-view artifacts, equivalent to
/// the KCL enum `std::view::Orientation`. Keeping it here means the wire model
/// does not depend on kcl-lib's execution types.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, JsonSchema, PartialEq, Eq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub enum ArtifactOrientation {
    Front,
    Back,
    Left,
    Right,
    Top,
    Bottom,
    Isometric,
}

/// API-owned camera projection used by named-view artifacts, equivalent to the
/// KCL enum `std::view::Projection`. See [`ArtifactOrientation`].
#[derive(Debug, Clone, Copy, Serialize, Deserialize, JsonSchema, PartialEq, Eq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub enum ArtifactProjection {
    Orthographic,
    Perspective,
}

/// API-owned visibility baseline used by named-view artifacts, equivalent to
/// the KCL enum `std::view::Visibility`. `Show` means every object is visible
/// except those the view's hide list names; `Hide` means the reverse.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, JsonSchema, PartialEq, Eq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub enum ArtifactVisibility {
    Show,
    Hide,
}

/// Where a named view's camera looks from: one variant per KCL constructor
/// function, so a stored view can never carry both a curated orientation and a
/// custom direction.
#[allow(clippy::large_enum_variant)]
#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ArtifactCameraLook {
    /// A curated orientation, from `view::oriented`.
    Oriented { orientation: ArtifactOrientation },
    /// A custom look direction, from `view::directed`. Both vectors are
    /// directions rather than positions, so their `units` are absent, and both
    /// are already normalized.
    Directed {
        direction: ArtifactPoint3d,
        up: ArtifactPoint3d,
    },
}

/// API-owned camera intent used by named-view artifacts. It mirrors kcl-lib's
/// `CameraView` JSON shape while keeping kcl-api independent of execution
/// internals, as [`ArtifactPlaneInfo`] does for planes.
///
/// The values are intent, not a snapshot of engine camera state: an absent
/// field is resolved by whichever consumer activates the view. Every length is
/// in millimeters, converted when the view was constructed.
#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub struct ArtifactCameraView {
    pub look: ArtifactCameraLook,
    /// The point the camera looks at, in millimeters. Absent means: center on
    /// the bounds of the model at activation.
    pub target: Option<ArtifactPoint3d>,
    /// The distance from the camera to the target, in millimeters. Absent
    /// means: fit the model at activation.
    pub distance: Option<f64>,
    pub projection: ArtifactProjection,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub struct CompositeSolid {
    pub id: ArtifactId,
    /// Whether this artifact has been used in a subsequent operation
    pub consumed: bool,
    pub sub_type: CompositeSolidSubType,
    /// Index of this output in the expression result, for operations that
    /// return multiple selectable bodies from one KCL variable.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output_index: Option<usize>,
    /// Constituent solids of the composite solid.
    pub solid_ids: Vec<ArtifactId>,
    /// Tool solids used for asymmetric operations like subtract.
    pub tool_ids: Vec<ArtifactId>,
    pub code_ref: CodeRef,
    /// This is the ID of the composite solid that this is part of, if any, as a
    /// composite solid can be used as input for another composite solid.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub composite_solid_id: Option<ArtifactId>,
    /// Pattern operations that use this composite solid as their source.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub pattern_ids: Vec<ArtifactId>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, JsonSchema, PartialEq, Eq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub enum CompositeSolidSubType {
    Intersect,
    Subtract,
    Split,
    Union,
}

/// One completed Boolean call, in execution order within its module.
/// The source range can point into a function defined in another module.
/// Body IDs follow KCL return order and can include reused inputs or be empty.
#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, Eq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub struct BooleanResult {
    pub module_id: ModuleId,
    pub source_range: SourceRange,
    pub operation: CompositeSolidSubType,
    pub command_id: Uuid,
    pub output_ids: Vec<Uuid>,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub struct Plane {
    pub id: ArtifactId,
    pub path_ids: Vec<ArtifactId>,
    pub code_ref: CodeRef,
    /// The evaluated transform from plane creation. Origin is in millimeters;
    /// axes are unitless. Absent for planes only referenced by sketch commands.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plane_info: Option<ArtifactPlaneInfo>,
    /// The unscaled plane size in millimeters, before view-dependent scaling.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<f64>,
    /// Visibility after plane creation and subsequent ObjectVisible commands.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub hidden: bool,
    /// The color from the last PlaneSetColor command, if any.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<ArtifactColor>,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub struct Path {
    pub id: ArtifactId,
    pub sub_type: PathSubType,
    pub plane_id: ArtifactId,
    pub seg_ids: Vec<ArtifactId>,
    /// Whether this artifact has been used in a subsequent operation
    pub consumed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    /// The sweep, if any, that this Path serves as the base path for.
    /// corresponds to `path_id` on the Sweep.
    pub sweep_id: Option<ArtifactId>,
    /// The sweep, if any, that this Path serves as the trajectory for.
    pub trajectory_sweep_id: Option<ArtifactId>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub solid2d_id: Option<ArtifactId>,
    pub code_ref: CodeRef,
    /// This is the ID of the composite solid that this is part of, if any, as
    /// this can be used as input for another composite solid.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub composite_solid_id: Option<ArtifactId>,
    /// For sketch paths, the ID of the sketch block this path was created
    /// from. `None` for region paths and paths created in other ways.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sketch_block_id: Option<ArtifactId>,
    /// For region paths, the ID of the sketch path this region was created
    /// from. `None` for sketch paths.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origin_path_id: Option<ArtifactId>,
    /// The hole, if any, from a subtract2d() call.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inner_path_id: Option<ArtifactId>,
    /// The `Path` that this is a hole of, if any. The inverse link of
    /// `inner_path_id`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub outer_path_id: Option<ArtifactId>,
    /// Pattern operations that use this path as their source.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub pattern_ids: Vec<ArtifactId>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, JsonSchema, PartialEq, Eq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub enum PathSubType {
    Sketch,
    Region,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub struct Segment {
    pub id: ArtifactId,
    pub path_id: ArtifactId,
    /// The original segment this segment was cloned from, if any. For clones
    /// of clones, this continues to point to the originating segment.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_segment_id: Option<ArtifactId>,
    /// If this artifact is a segment in a region, the segment in the original
    /// sketch that this was derived from.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub original_seg_id: Option<ArtifactId>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub surface_id: Option<ArtifactId>,
    pub edge_ids: Vec<ArtifactId>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub edge_cut_id: Option<ArtifactId>,
    pub code_ref: CodeRef,
    pub common_surface_ids: Vec<ArtifactId>,
}

/// A sweep is a more generic term for extrude, revolve, loft, sweep, and blend.
#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub struct Sweep {
    pub id: ArtifactId,
    pub sub_type: SweepSubType,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path_id: Option<ArtifactId>,
    pub surface_ids: Vec<ArtifactId>,
    pub edge_ids: Vec<ArtifactId>,
    pub code_ref: CodeRef,
    /// The original sweep this body was cloned from, if any. For clones of
    /// clones, this continues to point to the originating sweep.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_sweep_id: Option<ArtifactId>,
    /// ID of trajectory path for sweep, if any
    /// Only applicable to SweepSubType::Sweep and SweepSubType::Blend, which
    /// can use a second path-like input
    pub trajectory_id: Option<ArtifactId>,
    pub method: ArtifactSweepMethod,
    /// Whether this artifact has been used in a subsequent operation
    pub consumed: bool,
    /// Pattern operations that use this sweep as their source.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub pattern_ids: Vec<ArtifactId>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, JsonSchema, PartialEq, Eq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub enum SweepSubType {
    Extrusion,
    ExtrusionTwist,
    Revolve,
    RevolveAboutEdge,
    Loft,
    Blend,
    Sweep,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub struct Solid2d {
    pub id: ArtifactId,
    pub path_id: ArtifactId,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub struct PrimitiveFace {
    pub id: ArtifactId,
    pub solid_id: ArtifactId,
    pub code_ref: CodeRef,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub struct PrimitiveEdge {
    pub id: ArtifactId,
    pub solid_id: ArtifactId,
    pub code_ref: CodeRef,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub struct PlaneOfFace {
    pub id: ArtifactId,
    pub face_id: ArtifactId,
    pub code_ref: CodeRef,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub struct StartSketchOnFace {
    pub id: ArtifactId,
    pub face_id: ArtifactId,
    pub code_ref: CodeRef,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub struct StartSketchOnPlane {
    pub id: ArtifactId,
    pub plane_id: ArtifactId,
    pub code_ref: CodeRef,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub struct SketchBlock {
    pub id: ArtifactId,
    /// The semantic standard plane name when the sketch block is on a standard plane.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub standard_plane: Option<PlaneName>,
    /// The concrete plane artifact ID backing the sketch block, when one is available.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plane_id: Option<ArtifactId>,
    /// The evaluated plane data backing the sketch block, when the sketch is on a plane.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plane_info: Option<ArtifactPlaneInfo>,
    /// The path artifact ID created from the sketch block, if there is one.
    /// There are edge cases when a path isn't created, like when there are no
    /// segments.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path_id: Option<ArtifactId>,
    pub code_ref: CodeRef,
    /// The sketch ID (ObjectId) for the sketch scene object.
    pub sketch_id: ObjectId,
    /// Sketch Solve requires a trailing block on a statically recognized
    /// builtin sketch call.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub visual_editing_disabled: bool,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, JsonSchema, PartialEq, Eq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub enum SketchBlockConstraintType {
    Angle,
    Coincident,
    Distance,
    Diameter,
    EqualRadius,
    Fixed,
    HorizontalDistance,
    VerticalDistance,
    Horizontal,
    LinesEqualLength,
    Midpoint,
    Parallel,
    Perpendicular,
    Radius,
    Symmetric,
    Tangent,
    Vertical,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub struct SketchBlockConstraint {
    pub id: ArtifactId,
    /// The sketch ID (ObjectId) that owns this constraint.
    pub sketch_id: ObjectId,
    /// The constraint ID (ObjectId) for the constraint scene object.
    pub constraint_id: ObjectId,
    pub constraint_type: SketchBlockConstraintType,
    pub code_ref: CodeRef,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub struct Wall {
    pub id: ArtifactId,
    pub seg_id: ArtifactId,
    pub edge_cut_edge_ids: Vec<ArtifactId>,
    pub sweep_id: ArtifactId,
    pub path_ids: Vec<ArtifactId>,
    /// This is for the sketch-on-face plane, not for the wall itself.  Traverse
    /// to the extrude and/or segment to get the wall's code_ref.
    pub face_code_ref: CodeRef,
    /// The command ID that got the data for this wall. Used for stable sorting.
    pub cmd_id: Uuid,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub struct Cap {
    pub id: ArtifactId,
    pub sub_type: CapSubType,
    pub edge_cut_edge_ids: Vec<ArtifactId>,
    pub sweep_id: ArtifactId,
    pub path_ids: Vec<ArtifactId>,
    /// This is for the sketch-on-face plane, not for the cap itself.  Traverse
    /// to the extrude and/or segment to get the cap's code_ref.
    pub face_code_ref: CodeRef,
    /// The command ID that got the data for this cap. Used for stable sorting.
    pub cmd_id: Uuid,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, JsonSchema, PartialEq, Eq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub enum CapSubType {
    Start,
    End,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub struct SweepEdge {
    pub id: ArtifactId,
    pub sub_type: SweepEdgeSubType,
    pub seg_id: ArtifactId,
    pub cmd_id: Uuid,
    // This is only used for sorting, not for the actual artifact.
    #[serde(skip)]
    pub index: usize,
    pub sweep_id: ArtifactId,
    pub common_surface_ids: Vec<ArtifactId>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, JsonSchema, PartialEq, Eq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub enum SweepEdgeSubType {
    Opposite,
    Adjacent,
    PreviousAdjacent,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub struct EdgeCut {
    pub id: ArtifactId,
    pub sub_type: EdgeCutSubType,
    /// Index of the source selector in an `edges` argument, when this edge cut
    /// was created from an edge-reference command.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_selector_index: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub consumed_edge_id: Option<ArtifactId>,
    pub edge_ids: Vec<ArtifactId>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub surface_id: Option<ArtifactId>,
    pub code_ref: CodeRef,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, JsonSchema, PartialEq, Eq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub enum EdgeCutSubType {
    Fillet,
    Chamfer,
    Custom,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub struct EdgeCutEdge {
    pub id: ArtifactId,
    pub edge_cut_id: ArtifactId,
    pub surface_id: ArtifactId,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub struct Helix {
    pub id: ArtifactId,
    /// The axis of the helix.  Currently this is always an edge ID, but we may
    /// add axes to the graph.
    pub axis_id: Option<ArtifactId>,
    pub code_ref: CodeRef,
    /// The sweep, if any, that this Helix serves as the trajectory for.
    pub trajectory_sweep_id: Option<ArtifactId>,
    /// Whether this artifact has been used in a subsequent operation
    pub consumed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, Eq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub struct ImportedGeometryArtifact {
    pub id: ArtifactId,
    pub code_ref: CodeRef,
    #[serde(default)]
    pub consumed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub struct GdtAnnotationArtifact {
    pub id: ArtifactId,
    pub code_ref: CodeRef,
    #[serde(default)]
    pub consumed: bool,
    /// The annotation KCL asked the engine to create. Absent in artifact graphs
    /// from engines whose KCL predates this field.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub definition: Option<Box<GdtAnnotationDefinition>>,
}

/// A GD&T annotation as KCL sent it to the engine: evaluated arguments with
/// defaults applied. Lengths are in millimeters unless noted.
#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub struct GdtAnnotationDefinition {
    /// The frame plane. Its axes orient the annotation, which the engine places
    /// relative to its attachment point rather than the plane's origin.
    pub plane: ArtifactPlaneInfo,
    /// Offset from the attachment point along the plane's X and Y axes.
    pub offset: [f64; 2],
    /// Text scale. At 1, a line of text is 8 mm tall.
    pub font_scale: f64,
    /// Resolution of the engine's text texture, in points.
    pub font_point_size: u32,
    /// The program's length unit when the annotation was created. Tolerances
    /// use this unit.
    pub units: UnitLength,
    pub kind: GdtAnnotationKind,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum GdtAnnotationKind {
    /// A leader from a face or edge to a feature control frame, a datum label
    /// or a note.
    FeatureControl(GdtFeatureControl),
    /// Text in the frame plane, such as a free note.
    FeatureTag(GdtFeatureTag),
    /// A dimension measured between two features.
    Dimension(GdtDimension),
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub struct GdtFeatureControl {
    pub target: GdtTarget,
    pub leader_position: GdtLeaderPosition,
    pub leader_type: GdtLeaderType,
    /// Size of the leader symbol, as the engine receives it.
    pub leader_scale: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub control_frame: Option<GdtControlFrame>,
    /// The label of the datum this annotation defines.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub defined_datum: Option<char>,
    /// Text shown before the control frame.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prefix: Option<String>,
    /// Decimal places for tolerance values.
    pub precision: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub struct GdtFeatureTag {
    pub target: GdtTarget,
    pub leader_position: GdtLeaderPosition,
    pub leader_type: GdtLeaderType,
    /// Size of the leader symbol, as the engine receives it.
    pub leader_scale: f64,
    pub key: String,
    pub value: String,
    pub show_key: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub struct GdtDimension {
    pub from: GdtDimensionEnd,
    pub to: GdtDimensionEnd,
    /// Tolerance in the definition's units. Absent when zero, which the engine
    /// does not draw.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tolerance: Option<f64>,
    /// Decimal places for tolerance values.
    pub precision: u32,
    pub arrow_scale: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub struct GdtDimensionEnd {
    pub target: GdtTarget,
    pub position: GdtLeaderPosition,
}

/// The feature an annotation points to.
#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum GdtTarget {
    /// A face, edge or plane, by its ID.
    Entity { id: ArtifactId },
    /// An edge identified by the faces around it.
    Edge(GdtEdgeTarget),
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub struct GdtEdgeTarget {
    pub side_faces: Vec<ArtifactId>,
    /// Picks one edge when several lie between the side faces.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub end_faces: Vec<ArtifactId>,
    /// Picks one edge when several match. When absent, the engine uses the
    /// first matching edge.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub index: Option<u32>,
}

/// Where on its target the leader attaches.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum GdtLeaderPosition {
    /// A position in the target's parameter range, from 0 to 1.
    NormalizedPos { x: f64, y: f64 },
    /// The target's center, such as a cylinder's axis.
    Centroid,
    /// The previous dimension end projected onto this planar target.
    StepFrom,
    /// Chosen by the engine from the target's shape.
    Auto,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, JsonSchema, PartialEq, Eq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub enum GdtLeaderType {
    None,
    Arrow,
    Dot,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub struct GdtControlFrame {
    pub characteristic: GdtCharacteristic,
    /// Whether the tolerance zone is a diameter.
    pub diameter: bool,
    /// Tolerance in the definition's units.
    pub tolerance: f64,
    /// Datum references, primary first.
    pub datums: Vec<char>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, JsonSchema, PartialEq, Eq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub enum GdtCharacteristic {
    Flatness,
    Straightness,
    Circularity,
    Cylindricity,
    Concentricity,
    Symmetry,
    Runout,
    ProfileLine,
    ProfileSurface,
    Position,
    Angularity,
    Perpendicularity,
    Parallelism,
}

/// A named view declared in KCL by `view::named`: a display name, camera intent
/// and the objects the view shows or hides.
///
/// The view is data for a consumer to activate later, so this artifact holds no
/// engine geometry and its creation sends no engine command. The objects are
/// named by ARTIFACT id, so a consumer resolves each one through the artifact
/// graph; an extruded solid's engine id differs from its artifact id, and the
/// translation belongs to whoever applies the view.
#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub struct NamedViewArtifact {
    pub id: ArtifactId,
    /// The display name the author gave the view. Required, and unique among
    /// the views declared by the same module.
    pub name: String,
    /// Defining module id -- the module that calls `view::named`.
    pub declaring_module_id: ModuleId,
    pub camera: ArtifactCameraView,
    /// Whether objects start visible or hidden, which decides which of the two
    /// lists below can act.
    pub baseline: ArtifactVisibility,
    /// Artifacts the view shows. Meaningful under a `Hide` baseline, where they
    /// are the only visible objects.
    pub show_ids: Vec<ArtifactId>,
    /// Artifacts the view hides. Meaningful under a `Show` baseline, where they
    /// are the only hidden objects.
    pub hide_ids: Vec<ArtifactId>,
    pub code_ref: CodeRef,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub struct Pattern {
    pub id: ArtifactId,
    pub sub_type: PatternSubType,
    /// Geometry artifact that was the source of the pattern operation.
    pub source_id: ArtifactId,
    /// IDs of copied top-level objects created by the pattern operation.
    pub copy_ids: Vec<ArtifactId>,
    /// IDs of copied faces created by the pattern operation.
    pub copy_face_ids: Vec<ArtifactId>,
    /// IDs of copied edges created by the pattern operation.
    /// For edge i, copyEdgeOwnerIndices[i] is the index of its owner in copyIds.
    /// Older artifacts omit copyEdgeOwnerIndices.
    pub copy_edge_ids: Vec<ArtifactId>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub copy_edge_owner_indices: Vec<usize>,
    pub code_ref: CodeRef,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, JsonSchema, PartialEq, Eq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub enum PatternSubType {
    Circular,
    Linear,
    Transform,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Artifact {
    CompositeSolid(CompositeSolid),
    Plane(Plane),
    Path(Path),
    Segment(Segment),
    Solid2d(Solid2d),
    PrimitiveFace(PrimitiveFace),
    PrimitiveEdge(PrimitiveEdge),
    PlaneOfFace(PlaneOfFace),
    StartSketchOnFace(StartSketchOnFace),
    StartSketchOnPlane(StartSketchOnPlane),
    SketchBlock(SketchBlock),
    SketchBlockConstraint(SketchBlockConstraint),
    Sweep(Sweep),
    Wall(Wall),
    Cap(Cap),
    SweepEdge(SweepEdge),
    EdgeCut(EdgeCut),
    EdgeCutEdge(EdgeCutEdge),
    Helix(Helix),
    ImportedGeometry(ImportedGeometryArtifact),
    GdtAnnotation(GdtAnnotationArtifact),
    NamedView(NamedViewArtifact),
    Pattern(Pattern),
}

impl Artifact {
    pub fn id(&self) -> ArtifactId {
        match self {
            Self::CompositeSolid(a) => a.id,
            Self::Plane(a) => a.id,
            Self::Path(a) => a.id,
            Self::Segment(a) => a.id,
            Self::Solid2d(a) => a.id,
            Self::PrimitiveFace(a) => a.id,
            Self::PrimitiveEdge(a) => a.id,
            Self::PlaneOfFace(a) => a.id,
            Self::StartSketchOnFace(a) => a.id,
            Self::StartSketchOnPlane(a) => a.id,
            Self::SketchBlock(a) => a.id,
            Self::SketchBlockConstraint(a) => a.id,
            Self::Sweep(a) => a.id,
            Self::Wall(a) => a.id,
            Self::Cap(a) => a.id,
            Self::SweepEdge(a) => a.id,
            Self::EdgeCut(a) => a.id,
            Self::EdgeCutEdge(a) => a.id,
            Self::Helix(a) => a.id,
            Self::ImportedGeometry(a) => a.id,
            Self::GdtAnnotation(a) => a.id,
            Self::NamedView(a) => a.id,
            Self::Pattern(a) => a.id,
        }
    }

    /// The [`CodeRef`] for the artifact itself. See also
    /// [`Self::face_code_ref`].
    pub fn code_ref(&self) -> Option<&CodeRef> {
        match self {
            Self::CompositeSolid(a) => Some(&a.code_ref),
            Self::Plane(a) => Some(&a.code_ref),
            Self::Path(a) => Some(&a.code_ref),
            Self::Segment(a) => Some(&a.code_ref),
            Self::Solid2d(_) => None,
            Self::PrimitiveFace(a) => Some(&a.code_ref),
            Self::PrimitiveEdge(a) => Some(&a.code_ref),
            Self::PlaneOfFace(a) => Some(&a.code_ref),
            Self::StartSketchOnFace(a) => Some(&a.code_ref),
            Self::StartSketchOnPlane(a) => Some(&a.code_ref),
            Self::SketchBlock(a) => Some(&a.code_ref),
            Self::SketchBlockConstraint(a) => Some(&a.code_ref),
            Self::Sweep(a) => Some(&a.code_ref),
            Self::Wall(_) | Self::Cap(_) | Self::SweepEdge(_) => None,
            Self::EdgeCut(a) => Some(&a.code_ref),
            Self::EdgeCutEdge(_) => None,
            Self::Helix(a) => Some(&a.code_ref),
            Self::ImportedGeometry(a) => Some(&a.code_ref),
            Self::GdtAnnotation(a) => Some(&a.code_ref),
            Self::NamedView(a) => Some(&a.code_ref),
            Self::Pattern(a) => Some(&a.code_ref),
        }
    }

    /// The [`CodeRef`] referring to the face artifact that it's on, not the
    /// artifact itself.
    pub fn face_code_ref(&self) -> Option<&CodeRef> {
        match self {
            Self::PrimitiveFace(a) => Some(&a.code_ref),
            Self::Wall(a) => Some(&a.face_code_ref),
            Self::Cap(a) => Some(&a.face_code_ref),
            _ => None,
        }
    }

    /// Source reference carried by this artifact, including the owning face for walls and caps.
    pub fn source_ref_mut(&mut self) -> Option<&mut CodeRef> {
        match self {
            Self::CompositeSolid(a) => Some(&mut a.code_ref),
            Self::Plane(a) => Some(&mut a.code_ref),
            Self::Path(a) => Some(&mut a.code_ref),
            Self::Segment(a) => Some(&mut a.code_ref),
            Self::PrimitiveFace(a) => Some(&mut a.code_ref),
            Self::PrimitiveEdge(a) => Some(&mut a.code_ref),
            Self::PlaneOfFace(a) => Some(&mut a.code_ref),
            Self::StartSketchOnFace(a) => Some(&mut a.code_ref),
            Self::StartSketchOnPlane(a) => Some(&mut a.code_ref),
            Self::SketchBlock(a) => Some(&mut a.code_ref),
            Self::SketchBlockConstraint(a) => Some(&mut a.code_ref),
            Self::Sweep(a) => Some(&mut a.code_ref),
            Self::EdgeCut(a) => Some(&mut a.code_ref),
            Self::Helix(a) => Some(&mut a.code_ref),
            Self::ImportedGeometry(a) => Some(&mut a.code_ref),
            Self::GdtAnnotation(a) => Some(&mut a.code_ref),
            Self::NamedView(a) => Some(&mut a.code_ref),
            Self::Pattern(a) => Some(&mut a.code_ref),
            Self::Wall(a) => Some(&mut a.face_code_ref),
            Self::Cap(a) => Some(&mut a.face_code_ref),
            Self::Solid2d(_) | Self::SweepEdge(_) | Self::EdgeCutEdge(_) => None,
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema, ts_rs::TS)]
#[ts(export_to = "Artifact.ts")]
#[serde(rename_all = "camelCase")]
pub struct ArtifactGraph {
    map: IndexMap<ArtifactId, Artifact>,
    item_count: usize,
    // Repeated calls at the same source range can return different bodies.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub boolean_results: Vec<BooleanResult>,
}

impl ArtifactGraph {
    pub fn from_parts(map: IndexMap<ArtifactId, Artifact>, item_count: usize) -> Self {
        Self {
            map,
            item_count,
            ..Default::default()
        }
    }

    /// Extract the artifact map and item count, discarding the Boolean call history.
    pub fn into_parts(self) -> (IndexMap<ArtifactId, Artifact>, usize) {
        (self.map, self.item_count)
    }

    pub fn item_count(&self) -> usize {
        self.item_count
    }

    pub fn get(&self, id: &ArtifactId) -> Option<&Artifact> {
        self.map.get(id)
    }

    pub fn get_mut(&mut self, id: &ArtifactId) -> Option<&mut Artifact> {
        self.map.get_mut(id)
    }

    pub fn len(&self) -> usize {
        self.map.len()
    }

    pub fn is_empty(&self) -> bool {
        self.map.is_empty()
    }

    pub fn iter(&self) -> impl Iterator<Item = (&ArtifactId, &Artifact)> {
        self.map.iter()
    }

    pub fn values(&self) -> impl Iterator<Item = &Artifact> {
        self.map.values()
    }

    pub fn values_mut(&mut self) -> impl Iterator<Item = &mut Artifact> {
        self.map.values_mut()
    }

    pub fn clear(&mut self) {
        self.map.clear();
        self.item_count = 0;
        self.boolean_results.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_artifact_graph_json_round_trip() {
        let graph = ArtifactGraph::default();
        let json = serde_json::to_string(&graph).unwrap();

        assert_eq!(json, r#"{"map":{},"itemCount":0}"#);
        assert_eq!(serde_json::from_str::<ArtifactGraph>(&json).unwrap(), graph);
    }

    #[test]
    fn boolean_results_round_trip_and_clear_with_the_graph() {
        let json = serde_json::json!({
            "map": {}, "itemCount": 1,
            "booleanResults": [{
                "moduleId": 0, "sourceRange": [4, 16, 0], "operation": "subtract",
                "commandId": "faa02d6a-31bb-46e1-a0de-810ad13cd9cc", "outputIds": []
            }]
        });
        let mut graph: ArtifactGraph = serde_json::from_value(json.clone()).unwrap();
        assert_eq!(serde_json::to_value(&graph).unwrap(), json);
        graph.clear();
        assert_eq!(graph, ArtifactGraph::default());
    }

    #[test]
    fn artifact_sweep_method_uses_engine_json_shape() {
        assert_eq!(serde_json::to_string(&ArtifactSweepMethod::New).unwrap(), r#""new""#);
        assert_eq!(
            serde_json::to_string(&ArtifactSweepMethod::Merge).unwrap(),
            r#""merge""#
        );
    }

    #[test]
    fn gdt_annotation_without_definition_decodes() {
        // Engines running older KCL send GD&T artifacts without a definition.
        let json = r#"{"type":"gdtAnnotation","id":"00000000-0000-0000-0000-000000000000","codeRef":{"range":[0,0,0],"nodePath":{"steps":[]}},"consumed":false}"#;
        let Artifact::GdtAnnotation(annotation) = serde_json::from_str::<Artifact>(json).unwrap() else {
            panic!("expected a GD&T annotation");
        };
        assert!(annotation.definition.is_none());
    }
}
