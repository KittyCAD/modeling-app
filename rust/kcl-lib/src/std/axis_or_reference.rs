//! Types for referencing an axis or edge.

use kittycad_modeling_cmds::shared::EdgeSpecifier as ModelingEdgeSpecifier;

use super::DEFAULT_TOLERANCE_MM;
use super::args::FromKclValue;
use super::args::TyF64;
use crate::KclError;
use crate::errors::KclErrorDetails;
use crate::execution::ExecState;
use crate::execution::KclValue;
use crate::execution::Plane;
use crate::execution::Segment;
use crate::execution::SegmentKind;
use crate::execution::SegmentRepr;
use crate::execution::Sketch;
use crate::execution::Solid;
use crate::execution::TagIdentifier;
use crate::std::Args;
use crate::std::edge::UnresolvedEdgeSpecifier;
use crate::std::fillet::EdgeReference;
use crate::std::sketch::FaceTag;

pub(crate) fn check_draft_construction_edge(
    value: &KclValue,
    exec_state: &ExecState,
    args: &Args,
    use_as: &str,
) -> Result<(), KclError> {
    if !exec_state.is_validating_draft() {
        return Ok(());
    }
    if let KclValue::Segment { value } = value
        && let SegmentRepr::Solved { segment } = &value.repr
        && segment.is_construction()
    {
        return Err(KclError::new_semantic(KclErrorDetails::new(
            format!("Cannot use a construction segment as a {use_as} while editing"),
            vec![args.source_range],
        )));
    }
    if let KclValue::TagIdentifier(tag) = value
        && let Some(path) = tag.get_cur_info().and_then(|info| info.path.as_ref())
        && !path.is_straight_line()
    {
        return Err(KclError::new_semantic(KclErrorDetails::new(
            format!("Cannot use a curved {use_as} while editing"),
            vec![args.source_range],
        )));
    }
    let points_length = |start: [f64; 2], end: [f64; 2]| libm::hypot(end[0] - start[0], end[1] - start[1]);
    let length = match value {
        KclValue::Segment { value } => match &value.repr {
            SegmentRepr::Solved { segment } => match &segment.kind {
                SegmentKind::Line { start, end, .. } => Some(points_length(
                    start.clone().map(|v| v.unwrap_to_mm()),
                    end.clone().map(|v| v.unwrap_to_mm()),
                )),
                _ => None,
            },
            SegmentRepr::Unsolved { .. } => None,
        },
        KclValue::TagIdentifier(tag) => tag
            .get_cur_info()
            .and_then(|info| info.path.as_ref())
            .filter(|path| path.is_straight_line())
            .map(|path| {
                points_length(
                    path.get_from().map(|v| v.unwrap_to_mm()),
                    path.get_to().map(|v| v.unwrap_to_mm()),
                )
            }),
        _ => {
            let direction = value
                .as_object()
                .and_then(|object| object.get("direction"))
                .unwrap_or(value);
            <[TyF64; 3]>::from_kcl_val(direction)
                .map(|[x, y, z]| libm::hypot(libm::hypot(x.unwrap_to_mm(), y.unwrap_to_mm()), z.unwrap_to_mm()))
                .or_else(|| {
                    <[TyF64; 2]>::from_kcl_val(direction).map(|[x, y]| libm::hypot(x.unwrap_to_mm(), y.unwrap_to_mm()))
                })
        }
    };
    if length.is_some_and(|length| !length.is_finite() || length <= DEFAULT_TOLERANCE_MM) {
        return Err(KclError::new_semantic(KclErrorDetails::new(
            format!("Cannot use a collapsed {use_as} while editing"),
            vec![args.source_range],
        )));
    }
    Ok(())
}

/// A 2D axis or tagged edge.
#[derive(Debug, Clone, PartialEq)]
pub enum Axis2dOrEdgeReference {
    /// 2D axis and origin.
    Axis { direction: [TyF64; 2], origin: [TyF64; 2] },
    /// Tagged edge
    Edge(EdgeReference),
    /// Edge specifier with side faces, end faces, and index.
    EdgeSpecifier(ModelingEdgeSpecifier),
}

/// A 3D mirror target.
#[derive(Debug, Clone, PartialEq)]
pub enum MirrorAcross3d {
    /// 3D axis and origin.
    Axis {
        direction: Box<[TyF64; 3]>,
        origin: Box<[TyF64; 3]>,
    },
    /// Tagged edge.
    Edge(Box<EdgeReference>),
    /// Edge identified by adjacent faces.
    EdgeSpecifier(UnresolvedEdgeSpecifier),
    /// A plane.
    Plane(Box<Plane>),
}

impl Axis2dOrEdgeReference {
    /// Use a sketch-solve segment by finding its engine ID.
    pub fn from_segment(segment: &Segment) -> Result<Self, KclError> {
        match &segment.kind {
            SegmentKind::Line { .. } => Ok(Self::Edge(EdgeReference::Uuid(segment.id))),
            SegmentKind::Point { .. } => Err(KclError::new_type(KclErrorDetails {
                source_ranges: segment.meta.iter().map(|meta| meta.source_range).collect(),
                backtrace: Default::default(),
                message: "Cannot use a point as an axis".to_owned(),
            })),
            SegmentKind::Arc { .. } => Err(KclError::new_type(KclErrorDetails {
                source_ranges: segment.meta.iter().map(|meta| meta.source_range).collect(),
                backtrace: Default::default(),
                message: "Cannot use an arc as an axis".to_owned(),
            })),
            SegmentKind::Circle { .. } => Err(KclError::new_type(KclErrorDetails {
                source_ranges: segment.meta.iter().map(|meta| meta.source_range).collect(),
                backtrace: Default::default(),
                message: "Cannot use a circle as an axis".to_owned(),
            })),
            SegmentKind::ControlPointSpline { .. } => Err(KclError::new_type(KclErrorDetails {
                source_ranges: segment.meta.iter().map(|meta| meta.source_range).collect(),
                backtrace: Default::default(),
                message: "Cannot use a control point spline as an axis".to_owned(),
            })),
        }
    }
}

impl MirrorAcross3d {
    /// Use a sketch-solve segment by finding its engine ID.
    pub fn from_segment(segment: &Segment) -> Result<Self, KclError> {
        match &segment.kind {
            SegmentKind::Line { .. } => Ok(Self::Edge(Box::new(EdgeReference::Uuid(segment.id)))),
            SegmentKind::Point { .. } => Err(KclError::new_type(KclErrorDetails {
                source_ranges: segment.meta.iter().map(|meta| meta.source_range).collect(),
                backtrace: Default::default(),
                message: "Cannot use a point as an axis".to_owned(),
            })),
            SegmentKind::Arc { .. } => Err(KclError::new_type(KclErrorDetails {
                source_ranges: segment.meta.iter().map(|meta| meta.source_range).collect(),
                backtrace: Default::default(),
                message: "Cannot use an arc as an axis".to_owned(),
            })),
            SegmentKind::Circle { .. } => Err(KclError::new_type(KclErrorDetails {
                source_ranges: segment.meta.iter().map(|meta| meta.source_range).collect(),
                backtrace: Default::default(),
                message: "Cannot use a circle as an axis".to_owned(),
            })),
            SegmentKind::ControlPointSpline { .. } => Err(KclError::new_type(KclErrorDetails {
                source_ranges: segment.meta.iter().map(|meta| meta.source_range).collect(),
                backtrace: Default::default(),
                message: "Cannot use a control point spline as an axis".to_owned(),
            })),
        }
    }
}

/// A 3D axis or tagged edge.
#[allow(clippy::large_enum_variant)]
#[derive(Debug, Clone, PartialEq)]
pub enum Axis3dOrEdgeReference {
    /// 3D axis and origin.
    Axis { direction: [TyF64; 3], origin: [TyF64; 3] },
    /// Tagged edge
    Edge(EdgeReference),
    /// Edge specifier with side faces, end faces, and index.
    EdgeSpecifier(ModelingEdgeSpecifier),
}

impl Axis3dOrEdgeReference {
    /// Use a sketch-solve segment by finding its engine ID.
    pub fn from_segment(segment: &Segment) -> Result<Self, KclError> {
        match &segment.kind {
            SegmentKind::Line { .. } => Ok(Self::Edge(EdgeReference::Uuid(segment.id))),
            SegmentKind::Point { .. } => Err(KclError::new_type(KclErrorDetails {
                source_ranges: segment.meta.iter().map(|meta| meta.source_range).collect(),
                backtrace: Default::default(),
                message: "Cannot use a point as an axis".to_owned(),
            })),
            SegmentKind::Arc { .. } => Err(KclError::new_type(KclErrorDetails {
                source_ranges: segment.meta.iter().map(|meta| meta.source_range).collect(),
                backtrace: Default::default(),
                message: "Cannot use an arc as an axis".to_owned(),
            })),
            SegmentKind::Circle { .. } => Err(KclError::new_type(KclErrorDetails {
                source_ranges: segment.meta.iter().map(|meta| meta.source_range).collect(),
                backtrace: Default::default(),
                message: "Cannot use a circle as an axis".to_owned(),
            })),
            SegmentKind::ControlPointSpline { .. } => Err(KclError::new_type(KclErrorDetails {
                source_ranges: segment.meta.iter().map(|meta| meta.source_range).collect(),
                backtrace: Default::default(),
                message: "Cannot use a control point spline as an axis".to_owned(),
            })),
        }
    }
}

/// A 3D point or tagged edge.
#[allow(clippy::large_enum_variant)]
#[derive(Debug, Clone, PartialEq)]
pub enum Point3dOrEdgeReference {
    /// 3D point and origin.
    Point([TyF64; 3]),
    /// Tagged edge.
    Edge(EdgeReference),
    /// Edge specifier with side faces, end faces, and index.
    EdgeSpecifier(UnresolvedEdgeSpecifier),
}

impl Point3dOrEdgeReference {
    /// Use a sketch-solve segment by finding its engine ID.
    pub fn from_segment(segment: &Segment) -> Result<Self, KclError> {
        match &segment.kind {
            SegmentKind::Line { .. } => Ok(Self::Edge(EdgeReference::Uuid(segment.id))),
            SegmentKind::Point { position, .. } => Ok(Self::Point([
                position[0].clone(),
                position[1].clone(),
                TyF64::count(0.0),
            ])),
            SegmentKind::Arc { .. } => Err(KclError::new_type(KclErrorDetails {
                source_ranges: segment.meta.iter().map(|meta| meta.source_range).collect(),
                backtrace: Default::default(),
                message: "Cannot use an arc as a 3D point or edge reference".to_owned(),
            })),
            SegmentKind::Circle { .. } => Err(KclError::new_type(KclErrorDetails {
                source_ranges: segment.meta.iter().map(|meta| meta.source_range).collect(),
                backtrace: Default::default(),
                message: "Cannot use a circle as a 3D point or edge reference".to_owned(),
            })),
            SegmentKind::ControlPointSpline { .. } => Err(KclError::new_type(KclErrorDetails {
                source_ranges: segment.meta.iter().map(|meta| meta.source_range).collect(),
                backtrace: Default::default(),
                message: "Cannot use a control point spline as a 3D point or edge reference".to_owned(),
            })),
        }
    }
}

/// A 2D axis or a raw point2d.
#[derive(Debug, Clone, PartialEq)]
pub enum Axis2dOrPoint2d {
    /// 2D axis and origin.
    Axis { direction: [TyF64; 2], origin: [TyF64; 2] },
    /// Raw point2d.
    Point([TyF64; 2]),
}

impl Axis2dOrPoint2d {
    /// Convert to a 2D axis.
    pub fn to_point2d(&self) -> [TyF64; 2] {
        match self {
            Axis2dOrPoint2d::Axis { direction, origin: _ } => direction.clone(),
            Axis2dOrPoint2d::Point(point) => point.clone(),
        }
    }
}

/// A 3D axis or a raw point3d.
#[derive(Debug, Clone, PartialEq)]
pub enum Axis3dOrPoint3d {
    /// 3D axis and origin.
    Axis { direction: [TyF64; 3], origin: [TyF64; 3] },
    /// Raw point3d.
    Point([TyF64; 3]),
}

impl Axis3dOrPoint3d {
    /// Convert to a 3D axis.
    pub fn to_point3d(&self) -> [TyF64; 3] {
        match self {
            Axis3dOrPoint3d::Axis { direction, origin: _ } => direction.clone(),
            Axis3dOrPoint3d::Point(point) => point.clone(),
        }
    }

    pub fn axis_origin(&self) -> Option<[TyF64; 3]> {
        match self {
            Axis3dOrPoint3d::Axis { origin, .. } => Some(origin.clone()),
            Axis3dOrPoint3d::Point(..) => None,
        }
    }
}

/// A raw point3d, 3D axis, Edge, Face, Solid or Tag.
#[allow(clippy::large_enum_variant)]
#[derive(Debug, Clone, PartialEq)]
pub enum Point3dAxis3dOrGeometryReference {
    /// Raw point3d.
    Point([TyF64; 3]),
    /// 3D axis and origin.
    Axis { direction: [TyF64; 3], origin: [TyF64; 3] },
    /// Plane.
    Plane(Box<Plane>),
    /// Edge Reference.
    Edge(EdgeReference),
    /// Face.
    Face(FaceTag),
    /// Sketch.
    Sketch(Box<Sketch>),
    /// Solid.
    Solid(Box<Solid>),
    /// Tagged edge or face.
    TaggedEdgeOrFace(TagIdentifier),
    /// Extrude-to edge: `{ sideFaces = [...], endFaces = [...], index? }` (face tags or UUIDs).
    EdgeToReference(super::edge::UnresolvedEdgeSpecifier),
}
