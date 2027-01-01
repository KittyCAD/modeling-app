use std::sync::Arc;

use indexmap::IndexMap;
use kcl_error::ModuleId;
use kcl_error::SourceRange;
use schemars::JsonSchema;
use serde::Deserialize;
use serde::Serialize;
use serde_json::Value as JsonValue;

use crate::ArcDirection;
use crate::ArtifactId;
use crate::NumericType;
use crate::ObjectId;
use crate::UnitLength;

pub type KclObjectFields = IndexMap<String, KclValueView>;

/// A serializable, presentational view of any KCL value.
///
/// This type deliberately contains no executor state. Runtime values are
/// converted to it by `kcl-lib` before they cross an API boundary.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ts_rs::TS, JsonSchema)]
#[ts(export)]
#[serde(tag = "type")]
pub enum KclValueView {
    Uuid {
        value: uuid::Uuid,
    },
    Bool {
        value: bool,
    },
    Number {
        value: f64,
        ty: NumericType,
    },
    String {
        value: String,
    },
    /// Exposed by nominal identity, not by the variant's representation.
    Enum {
        enum_name: String,
        variant: String,
    },
    SketchVar {
        value: Box<SketchVarView>,
    },
    /// Sketch constraints are currently only shown in the debug memory pane.
    SketchConstraint {
        value: JsonValue,
    },
    Tuple {
        value: Vec<KclValueView>,
    },
    /// An array where all values have a shared type.
    HomArray {
        value: Vec<KclValueView>,
    },
    Object {
        value: KclObjectFields,
        constrainable: bool,
    },
    TagIdentifier {
        value: String,
    },
    TagDeclarator {
        value: String,
    },
    GdtAnnotation {
        value: Box<GdtAnnotationView>,
    },
    /// Camera values are currently only shown in the debug memory pane.
    CameraView {
        value: JsonValue,
    },
    /// Named views are consumed through the artifact graph, not program memory.
    NamedView {
        value: JsonValue,
    },
    Sheet {
        value: Box<SheetView>,
    },
    Projection {
        value: Arc<ProjectionView>,
    },
    AnchorOrientation {},
    Plane {
        value: Box<PlaneView>,
    },
    Face {
        value: Box<FaceView>,
    },
    BoundedEdge {
        value: BoundedEdgeView,
    },
    /// Standalone segments are currently only shown in the debug memory pane.
    Segment {
        value: JsonValue,
    },
    Sketch {
        value: Box<SketchView>,
    },
    Solid {
        value: Box<SolidView>,
    },
    AssemblyDefinition {},
    Part {
        value: Box<PartView>,
    },
    PartInstance {
        value: Box<PartInstanceView>,
    },
    Helix {
        value: Box<HelixView>,
    },
    ImportedGeometry(ImportedGeometryView),
    Function {},
    Block {},
    Module {
        value: ModuleId,
    },
    Type {
        experimental: bool,
    },
    KclNone {},
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ts_rs::TS, JsonSchema)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct SketchVarView {
    pub initial_value: f64,
    pub ty: NumericType,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq, JsonSchema)]
pub enum TagIdentifierViewType {
    #[default]
    TagIdentifier,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, ts_rs::TS, JsonSchema)]
#[ts(export)]
pub struct TagIdentifierView {
    #[serde(rename = "type")]
    #[ts(rename = "type", type = "\"TagIdentifier\"")]
    pub type_: TagIdentifierViewType,
    pub value: String,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq, JsonSchema)]
pub enum TagDeclaratorViewType {
    #[default]
    TagDeclarator,
}

/// The presentational portion of a tag declaration, including its source location.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, ts_rs::TS, JsonSchema)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct TagDeclaratorView {
    pub comment_start: usize,
    pub end: usize,
    pub module_id: ModuleId,
    pub start: usize,
    #[serde(rename = "type")]
    #[ts(rename = "type", type = "\"TagDeclarator\"")]
    pub type_: TagDeclaratorViewType,
    #[serde(rename = "value")]
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub digest: Option<[u8; 32]>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, ts_rs::TS, JsonSchema)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct GdtAnnotationView {
    pub id: uuid::Uuid,
}

/// A supported standard paper size.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, ts_rs::TS, JsonSchema)]
#[ts(export)]
pub enum StandardSheetSize {
    AnsiA,
    AnsiB,
    AnsiC,
    AnsiD,
    AnsiE,
    IsoA0,
    IsoA1,
    IsoA2,
    IsoA3,
    IsoA4,
}

/// The orientation selected for a drawing sheet.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, ts_rs::TS, JsonSchema)]
#[ts(export)]
pub enum SheetOrientation {
    Landscape,
    Portrait,
}

/// How a drawing sheet's dimensions were selected.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, ts_rs::TS, JsonSchema)]
#[ts(export)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SheetSizeSourceView {
    Standard { preset: StandardSheetSize },
    Custom,
}

/// A drawing sheet's name and oriented dimensions in their original units.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ts_rs::TS, JsonSchema)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct SheetView {
    pub size_source: SheetSizeSourceView,
    pub name: String,
    pub orientation: SheetOrientation,
    pub width: NumericValueView,
    pub height: NumericValueView,
}

/// An orthographic projection of one body.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ts_rs::TS, JsonSchema)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ProjectionView {
    /// Engine object ID of the source body in this execution.
    pub body_id: uuid::Uuid,
    pub frame: ProjectionFrameView,
    /// Curves in projection-local millimeters. Null means geometry was unavailable during mock execution.
    pub curves: Option<Vec<ProjectionCurveView>>,
    /// Loop indices address the returned curves, including holes.
    pub section_loops: Option<Vec<Vec<u32>>>,
    /// None signals an unsupported engine or a request without annotations.
    pub annotations: Option<Vec<ProjectedAnnotationView>>,
}

/// A feature label and its geometry anchors, in projection-local millimeters.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ts_rs::TS, JsonSchema)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ProjectedAnnotationView {
    pub id: uuid::Uuid,
    pub text: String,
    pub tip: [f64; 2],
    pub second_tip: Option<[f64; 2]>,
    pub label: [f64; 2],
}

/// Model-space coordinate system used to compute the projection.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, ts_rs::TS, JsonSchema)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ProjectionFrameView {
    /// Model-space point in millimeters that maps to the projected origin.
    pub origin: [f64; 3],
    /// Unit vector pointing right in the projection.
    pub x_axis: [f64; 3],
    /// Unit vector pointing up in the projection.
    pub y_axis: [f64; 3],
}

/// A curve and its source in the projected body.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ts_rs::TS, JsonSchema)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ProjectionCurveView {
    /// Segment index within the source section or silhouette for this projection.
    pub segment_index: u32,
    pub geometry: ProjectionCurveGeometryView,
    pub visibility: ProjectionCurveVisibilityView,
    pub source: ProjectionCurveSourceView,
}

/// Visibility from the projection's viewing direction.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, ts_rs::TS, JsonSchema)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum ProjectionCurveVisibilityView {
    Visible,
    Hidden,
}

/// Source topology in the current execution. Derived indices are local to this projection.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, ts_rs::TS, JsonSchema)]
#[ts(export)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum ProjectionCurveSourceView {
    Edge {
        edge_id: Option<uuid::Uuid>,
        edge_index: u32,
        section_index: u32,
    },
    Silhouette {
        face_id: Option<uuid::Uuid>,
        face_index: u32,
        silhouette_index: u32,
    },
}

/// Bounded 2D curve geometry in projection-local millimeters.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ts_rs::TS, JsonSchema)]
#[ts(export)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum ProjectionCurveGeometryView {
    Line {
        start: [f64; 2],
        end: [f64; 2],
    },
    CircularArc {
        origin: [f64; 2],
        radius: f64,
        /// Start angle in radians measured from the positive X axis toward the positive Y axis.
        start_angle: f64,
        /// End angle in radians measured from the positive X axis toward the positive Y axis.
        end_angle: f64,
        winding: ArcDirection,
    },
    Nurbs {
        control_points: Vec<[f64; 2]>,
        /// One weight per control point. An empty list means all weights are 1.
        weights: Vec<f64>,
        /// Full knot vector. The active domain runs from knot `order - 1` to knot `controlPoints.length`.
        knot_vector: Vec<f64>,
        /// Degree plus one.
        order: u32,
    },
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, ts_rs::TS, JsonSchema)]
#[ts(export)]
pub struct Point3dView {
    pub x: f64,
    pub y: f64,
    pub z: f64,
    pub units: Option<UnitLength>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ts_rs::TS, JsonSchema)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct PlaneView {
    pub artifact_id: ArtifactId,
    pub id: uuid::Uuid,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub object_id: Option<ObjectId>,
    pub kind: PlaneKindView,
    pub origin: Point3dView,
    pub x_axis: Point3dView,
    pub y_axis: Point3dView,
    pub z_axis: Point3dView,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, ts_rs::TS, JsonSchema)]
#[ts(export)]
pub enum PlaneKindView {
    #[serde(rename = "XY", alias = "xy")]
    XY,
    #[serde(rename = "XZ", alias = "xz")]
    XZ,
    #[serde(rename = "YZ", alias = "yz")]
    YZ,
    Custom,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ts_rs::TS, JsonSchema)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct FaceView {
    pub id: uuid::Uuid,
    pub artifact_id: ArtifactId,
    pub object_id: ObjectId,
    pub value: String,
    pub x_axis: Point3dView,
    pub y_axis: Point3dView,
    pub parent_solid: FaceParentSolidView,
    pub units: UnitLength,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ts_rs::TS, JsonSchema)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct FaceParentSolidView {
    pub solid_id: uuid::Uuid,
    pub creator_sketch_id: Option<uuid::Uuid>,
    pub creator_sketch_is_closed: Option<ProfileClosedView>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub edge_cut_ids: Vec<uuid::Uuid>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ts_rs::TS, JsonSchema)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct BoundedEdgeView {
    pub face_id: uuid::Uuid,
    pub edge_id: Option<uuid::Uuid>,
    pub lower_bound: f32,
    pub upper_bound: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ts_rs::TS, JsonSchema)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ImportedGeometryView {
    pub id: uuid::Uuid,
    pub value: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ts_rs::TS, JsonSchema)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct HelixView {
    pub value: uuid::Uuid,
    pub artifact_id: ArtifactId,
    pub revolutions: f64,
    pub angle_start: f64,
    pub ccw: bool,
    pub cylinder_id: Option<uuid::Uuid>,
    pub units: UnitLength,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ts_rs::TS, JsonSchema)]
#[ts(export)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum SketchSurfaceView {
    Plane(Box<PlaneView>),
    Face(Box<FaceView>),
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ts_rs::TS, JsonSchema)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct BasePathView {
    #[ts(type = "[number, number]")]
    pub from: [f64; 2],
    #[ts(type = "[number, number]")]
    pub to: [f64; 2],
    pub units: UnitLength,
    pub tag: Option<TagDeclaratorView>,
    #[serde(rename = "__geoMeta")]
    pub geo_meta: GeoMetaView,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, ts_rs::TS, JsonSchema)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct GeoMetaView {
    pub id: uuid::Uuid,
    pub source_range: SourceRange,
}

/// A sketch path containing the geometry and source data used by the editor.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ts_rs::TS, JsonSchema)]
#[ts(export)]
#[serde(tag = "type")]
pub enum PathView {
    ToPoint {
        #[serde(flatten)]
        base: BasePathView,
    },
    TangentialArcTo {
        #[serde(flatten)]
        base: BasePathView,
        center: [f64; 2],
        ccw: bool,
    },
    TangentialArc {
        #[serde(flatten)]
        base: BasePathView,
        center: [f64; 2],
        ccw: bool,
    },
    Circle {
        #[serde(flatten)]
        base: BasePathView,
        center: [f64; 2],
        radius: f64,
        ccw: bool,
    },
    CircleThreePoint {
        #[serde(flatten)]
        base: BasePathView,
        p1: [f64; 2],
        p2: [f64; 2],
        p3: [f64; 2],
    },
    ArcThreePoint {
        #[serde(flatten)]
        base: BasePathView,
        p1: [f64; 2],
        p2: [f64; 2],
        p3: [f64; 2],
    },
    Horizontal {
        #[serde(flatten)]
        base: BasePathView,
        x: f64,
    },
    AngledLineTo {
        #[serde(flatten)]
        base: BasePathView,
        x: Option<f64>,
        y: Option<f64>,
    },
    Base {
        #[serde(flatten)]
        base: BasePathView,
    },
    Arc {
        #[serde(flatten)]
        base: BasePathView,
        center: [f64; 2],
        radius: f64,
        ccw: bool,
    },
    Ellipse {
        #[serde(flatten)]
        base: BasePathView,
        center: [f64; 2],
        major_axis: [f64; 2],
        minor_radius: f64,
        ccw: bool,
    },
    Conic {
        #[serde(flatten)]
        base: BasePathView,
    },
    Bezier {
        #[serde(flatten)]
        base: BasePathView,
        control1: [f64; 2],
        control2: [f64; 2],
    },
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, ts_rs::TS, JsonSchema)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum ProfileClosedView {
    No,
    Maybe,
    Implicitly,
    Explicitly,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq, JsonSchema)]
pub enum SketchViewType {
    #[default]
    Sketch,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ts_rs::TS, JsonSchema)]
#[ts(export, rename = "SketchView")]
#[serde(rename_all = "camelCase")]
pub struct SketchView {
    #[serde(rename = "type")]
    #[ts(rename = "type", type = "\"Sketch\"")]
    pub type_: SketchViewType,
    pub id: uuid::Uuid,
    pub paths: Vec<PathView>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub inner_paths: Vec<PathView>,
    pub on: SketchSurfaceView,
    pub start: BasePathView,
    #[serde(default, skip_serializing_if = "IndexMap::is_empty")]
    pub tags: IndexMap<String, TagIdentifierView>,
    pub artifact_id: ArtifactId,
    pub original_id: uuid::Uuid,
    pub units: UnitLength,
    pub is_closed: ProfileClosedView,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ts_rs::TS, JsonSchema)]
#[ts(export)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ExtrudeSurfaceView {
    ExtrudePlane(SurfaceView),
    ExtrudeArc(SurfaceView),
    Chamfer(SurfaceView),
    Fillet(SurfaceView),
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ts_rs::TS, JsonSchema)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct SurfaceView {
    pub face_id: uuid::Uuid,
    pub tag: Option<TagDeclaratorView>,
    #[serde(flatten)]
    pub geo_meta: GeoMetaView,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, ts_rs::TS, JsonSchema)]
#[ts(export)]
pub struct NumericValueView {
    pub n: f64,
    pub ty: NumericType,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ts_rs::TS, JsonSchema)]
#[ts(export)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum EdgeCutView {
    Fillet {
        id: uuid::Uuid,
        radius: NumericValueView,
        #[serde(rename = "edgeId")]
        #[ts(rename = "edgeId")]
        edge_id: uuid::Uuid,
        tag: Option<TagDeclaratorView>,
    },
    Chamfer {
        id: uuid::Uuid,
        length: NumericValueView,
        #[serde(rename = "edgeId")]
        #[ts(rename = "edgeId")]
        edge_id: uuid::Uuid,
        tag: Option<TagDeclaratorView>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ts_rs::TS, JsonSchema)]
#[ts(export)]
#[serde(tag = "creatorType", rename_all = "camelCase")]
pub enum SolidCreatorView {
    Sketch(SketchView),
    Face {
        face_id: uuid::Uuid,
        solid_id: uuid::Uuid,
        sketch: SketchView,
    },
    Edge {
        edge_id: uuid::Uuid,
        body_id: uuid::Uuid,
    },
    Procedural,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq, JsonSchema)]
pub enum SolidViewType {
    #[default]
    Solid,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ts_rs::TS, JsonSchema)]
#[ts(export, rename = "SolidView")]
#[serde(rename_all = "camelCase")]
pub struct SolidView {
    #[serde(rename = "type")]
    #[ts(rename = "type", type = "\"Solid\"")]
    pub type_: SolidViewType,
    pub id: uuid::Uuid,
    pub original_id: uuid::Uuid,
    pub topology_id: uuid::Uuid,
    pub artifact_id: ArtifactId,
    /// Surface summaries are retained for the debug memory pane.
    pub value: Vec<ExtrudeSurfaceView>,
    #[serde(default, skip_serializing_if = "IndexMap::is_empty")]
    pub faces: IndexMap<String, TagIdentifierView>,
    #[serde(rename = "sketch")]
    pub creator: SolidCreatorView,
    pub start_cap_id: Option<uuid::Uuid>,
    pub end_cap_id: Option<uuid::Uuid>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub edge_cuts: Vec<EdgeCutView>,
    pub units: UnitLength,
    pub sectional: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ts_rs::TS, JsonSchema)]
#[ts(export, rename = "PartView")]
#[serde(rename_all = "camelCase")]
pub struct PartView {
    pub id: uuid::Uuid,
    pub solid: SolidView,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ts_rs::TS, JsonSchema)]
#[ts(export, rename = "PartInstanceView")]
#[serde(rename_all = "camelCase")]
pub struct PartInstanceView {
    pub part_id: uuid::Uuid,
    pub instance_id: uuid::Uuid,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn value_view_round_trips_through_json() {
        let value = KclValueView::Object {
            value: IndexMap::from([
                (
                    "length".to_owned(),
                    KclValueView::Number {
                        value: 12.5,
                        ty: NumericType::default(),
                    },
                ),
                (
                    "tag".to_owned(),
                    KclValueView::TagDeclarator {
                        value: "edge01".to_owned(),
                    },
                ),
            ]),
            constrainable: false,
        };

        let json = serde_json::to_value(&value).unwrap();
        let round_trip = serde_json::from_value(json).unwrap();
        assert_eq!(value, round_trip);
    }

    #[test]
    fn tag_declarator_keeps_the_existing_wire_shape() {
        let value = KclValueView::TagDeclarator {
            value: "edge01".to_owned(),
        };

        assert_eq!(
            serde_json::to_value(value).unwrap(),
            serde_json::json!({ "type": "TagDeclarator", "value": "edge01" })
        );
    }

    #[test]
    fn nested_tag_views_keep_their_discriminators_and_source_location() {
        let identifier = TagIdentifierView {
            type_: TagIdentifierViewType::TagIdentifier,
            value: "edge01".to_owned(),
        };
        assert_eq!(
            serde_json::to_value(identifier).unwrap(),
            serde_json::json!({ "type": "TagIdentifier", "value": "edge01" })
        );

        let declarator = TagDeclaratorView {
            comment_start: 4,
            end: 10,
            module_id: ModuleId::default(),
            start: 5,
            type_: TagDeclaratorViewType::TagDeclarator,
            name: "edge01".to_owned(),
            digest: None,
        };
        assert_eq!(
            serde_json::to_value(declarator).unwrap(),
            serde_json::json!({
                "commentStart": 4,
                "end": 10,
                "moduleId": 0,
                "start": 5,
                "type": "TagDeclarator",
                "value": "edge01"
            })
        );
    }

    #[test]
    fn edge_cut_views_keep_dimensions_and_camel_case_edge_ids() {
        let edge_id = uuid::Uuid::nil();
        let value = EdgeCutView::Fillet {
            id: uuid::Uuid::nil(),
            radius: NumericValueView {
                n: 2.0,
                ty: NumericType::default(),
            },
            edge_id,
            tag: None,
        };

        let json = serde_json::to_value(value).unwrap();
        assert_eq!(json["radius"]["n"], 2.0);
        assert_eq!(json["edgeId"], edge_id.to_string());
        assert!(json.get("edge_id").is_none());

        let value = EdgeCutView::Chamfer {
            id: uuid::Uuid::nil(),
            length: NumericValueView {
                n: 3.0,
                ty: NumericType::default(),
            },
            edge_id,
            tag: None,
        };
        let json = serde_json::to_value(value).unwrap();
        assert_eq!(json["length"]["n"], 3.0);
        assert_eq!(json["edgeId"], edge_id.to_string());
    }

    #[test]
    fn face_parent_solid_view_keeps_face_provenance() {
        let solid_id = uuid::Uuid::nil();
        let value = FaceParentSolidView {
            solid_id,
            creator_sketch_id: Some(solid_id),
            creator_sketch_is_closed: Some(ProfileClosedView::Explicitly),
            edge_cut_ids: vec![solid_id],
        };

        let json = serde_json::to_value(value).unwrap();
        assert_eq!(json["solidId"], solid_id.to_string());
        assert_eq!(json["creatorSketchId"], solid_id.to_string());
        assert_eq!(json["creatorSketchIsClosed"], "explicitly");
        assert_eq!(json["edgeCutIds"][0], solid_id.to_string());
    }
}
