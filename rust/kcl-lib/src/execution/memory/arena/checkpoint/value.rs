//! Reversible subset of interpreter values. A public KCL value export is lossy.

use std::sync::Arc;

use indexmap::IndexMap;
use kcl_api::ArtifactId;
use kcl_api::ObjectId;
use kcl_api::UnitLength;
use serde::Deserialize;
use serde::Serialize;
use uuid::Uuid;

use super::CheckpointEnvironmentRef;
use crate::KclError;
use crate::ModuleId;
use crate::NodePath;
use crate::execution::AbstractSegment;
use crate::execution::BasePath;
use crate::execution::CreatorEdge;
use crate::execution::CreatorFace;
use crate::execution::EdgeCut;
use crate::execution::EnvironmentRef;
use crate::execution::ExtrudeSurface;
use crate::execution::Face;
use crate::execution::FaceParentSolid;
use crate::execution::Geometry;
use crate::execution::KclValue;
use crate::execution::Metadata;
use crate::execution::Path;
use crate::execution::Plane;
use crate::execution::PlaneInfo;
use crate::execution::PlaneKind;
use crate::execution::Point3d;
use crate::execution::ProfileClosed;
use crate::execution::Segment;
use crate::execution::SegmentKind;
use crate::execution::SegmentRepr;
use crate::execution::Sketch;
use crate::execution::SketchSurface;
use crate::execution::Solid;
use crate::execution::SolidCreator;
use crate::execution::TagEngineInfo;
use crate::execution::TagIdentifier;
use crate::execution::kcl_value::EnumTypeDef;
use crate::execution::kcl_value::EnumValue;
use crate::execution::kcl_value::FunctionBody;
use crate::execution::kcl_value::FunctionSource;
use crate::execution::kcl_value::KclObjectKind;
use crate::execution::kcl_value::NamedParam;
use crate::execution::kcl_value::TypeDef;
use crate::execution::types::NumericType;
use crate::execution::types::PrimitiveType;
use crate::execution::types::RuntimeType;
use crate::parsing::ast::types::BoxNode;
use crate::parsing::ast::types::FunctionExpression;
use crate::parsing::ast::types::KclNone;
use crate::parsing::ast::types::Node;
use crate::parsing::ast::types::TagDeclarator;
use crate::parsing::ast::types::Type;
use crate::std::StdFnProps;

#[derive(Serialize, Deserialize)]
pub(in crate::execution) enum Value {
    Number(u64, NumericType, Vec<Metadata>),
    Bool(bool, Vec<Metadata>),
    String(String, Vec<Metadata>),
    Uuid(Uuid, Vec<Metadata>),
    None(KclNone, Vec<Metadata>),
    Module(ModuleId, Vec<Metadata>),
    Tuple(Vec<Value>, Vec<Metadata>),
    Array(Vec<Value>, RuntimeType),
    Object(Box<IndexMap<String, Value>>, bool, KclObjectKind, Vec<Metadata>),
    Plane(Box<PlaneValue>),
    Face(Box<FaceValue>),
    Sketch(Box<SketchValue>),
    Solid(Box<SolidValue>),
    Segment(Box<SegmentValue>),
    TagIdentifier(Box<TagValue>),
    TagDeclarator(BoxNode<TagDeclarator>),
    Enum(Arc<EnumTypeDef>, String, Vec<Metadata>),
    EnumType(Arc<EnumTypeDef>, bool, Vec<Metadata>),
    Function(Box<Function>, Vec<Metadata>),
    TypeAlias(RuntimeType, bool, Vec<Metadata>),
    NativeType(PrimitiveType, String, bool, Vec<Metadata>),
}

#[derive(Serialize, Deserialize)]
pub(in crate::execution) struct PlaneValue {
    id: Uuid,
    artifact_id: ArtifactId,
    object_id: Option<ObjectId>,
    kind: PlaneKind,
    info: PlaneInfo,
    meta: Vec<Metadata>,
}

#[derive(Serialize, Deserialize)]
pub(in crate::execution) struct FaceValue {
    id: Uuid,
    artifact_id: ArtifactId,
    object_id: ObjectId,
    value: String,
    x_axis: Point3d,
    y_axis: Point3d,
    parent_solid: FaceParentSolid,
    units: UnitLength,
    meta: Vec<Metadata>,
}

#[derive(Serialize, Deserialize)]
enum SurfaceValue {
    Plane(PlaneValue),
    Face(FaceValue),
}

#[derive(Serialize, Deserialize)]
enum CreatorValue {
    Sketch(SketchValue),
    Face {
        face_id: Uuid,
        solid_id: Uuid,
        sketch: SketchValue,
    },
    Edge(CreatorEdge),
    Procedural,
}

#[derive(Serialize, Deserialize)]
pub(in crate::execution) struct SketchValue {
    id: Uuid,
    paths: imbl::Vector<Path>,
    inner_paths: Vec<Path>,
    surface: SurfaceValue,
    start: BasePath,
    tags: IndexMap<String, TagValue>,
    artifact_id: ArtifactId,
    original_id: Uuid,
    origin_sketch_id: Option<Uuid>,
    mirror: Option<Uuid>,
    clone: Option<Uuid>,
    synthetic_jump_path_ids: Vec<Uuid>,
    units: UnitLength,
    meta: Vec<Metadata>,
    is_closed: ProfileClosed,
}

#[derive(Serialize, Deserialize)]
pub(in crate::execution) struct SegmentValue {
    id: Uuid,
    object_id: ObjectId,
    kind: SegmentKind,
    surface: SurfaceValue,
    sketch_id: Uuid,
    sketch: Option<SketchValue>,
    tag: Option<TagValue>,
    node_path: Option<NodePath>,
    meta: Vec<Metadata>,
    value_meta: Vec<Metadata>,
}

#[derive(Serialize, Deserialize)]
pub(in crate::execution) struct TagValue {
    value: String,
    info: Vec<(usize, TagInfo)>,
    meta: Vec<Metadata>,
}

#[derive(Serialize, Deserialize)]
struct TagInfo {
    id: Uuid,
    geometry: TagGeometry,
    path: Option<Path>,
    surface: Option<ExtrudeSurface>,
}

#[derive(Serialize, Deserialize)]
enum TagGeometry {
    Sketch(Box<SketchValue>),
    Solid(Box<SolidValue>),
}

#[derive(Serialize, Deserialize)]
pub(in crate::execution) struct SolidValue {
    id: Uuid,
    value_id: Uuid,
    topology_id: Uuid,
    tag_update_source_artifact_id: Option<ArtifactId>,
    pattern_source_artifact_id: Option<ArtifactId>,
    best_guess_body_type: Option<kittycad_modeling_cmds::shared::BodyType>,
    artifact_id: ArtifactId,
    value: Vec<ExtrudeSurface>,
    faces: IndexMap<String, TagValue>,
    creator: CreatorValue,
    start_cap_id: Option<Uuid>,
    end_cap_id: Option<Uuid>,
    edge_cuts: Vec<EdgeCut>,
    pending_edge_cut_ids: Vec<Uuid>,
    units: UnitLength,
    sectional: bool,
    meta: Vec<Metadata>,
}

#[derive(Serialize, Deserialize)]
pub(in crate::execution) struct Function {
    input_arg: Option<(String, Option<Type>)>,
    resolved_input_ty: Option<RuntimeType>,
    named_args: IndexMap<String, NamedParam>,
    return_type: Option<Node<Type>>,
    resolved_return_ty: Option<RuntimeType>,
    deprecated: bool,
    deprecated_since: Option<crate::execution::annotations::VersionConstraint>,
    experimental: bool,
    include_in_feature_tree: bool,
    body: Body,
    ast: BoxNode<FunctionExpression>,
}

#[derive(Serialize, Deserialize)]
enum Body {
    Builtin(String),
    Kcl(CheckpointEnvironmentRef, Option<String>),
}

impl Value {
    pub(in crate::execution) fn collect_environments(&self, pending: &mut Vec<EnvironmentRef>) {
        match self {
            Self::Function(function, _) => {
                if let Body::Kcl(environment, _) = &function.body {
                    pending.push(environment.0);
                }
            }
            Self::Tuple(values, _) | Self::Array(values, _) => {
                for value in values {
                    value.collect_environments(pending);
                }
            }
            Self::Object(values, ..) => {
                for value in values.values() {
                    value.collect_environments(pending);
                }
            }
            _ => {}
        }
    }

    pub(in crate::execution) fn capture(value: &KclValue) -> Result<Self, KclError> {
        Ok(match value {
            KclValue::Number { value, ty, meta } => Self::Number(value.to_bits(), *ty, meta.clone()),
            KclValue::Bool { value, meta } => Self::Bool(*value, meta.clone()),
            KclValue::String { value, meta } => Self::String(value.clone(), meta.clone()),
            KclValue::Uuid { value, meta } => Self::Uuid(*value, meta.clone()),
            KclValue::KclNone { value, meta } => Self::None(*value, meta.clone()),
            KclValue::Module { value, meta } => Self::Module(*value, meta.clone()),
            KclValue::Tuple { value, meta } => {
                Self::Tuple(value.iter().map(Self::capture).collect::<Result<_, _>>()?, meta.clone())
            }
            KclValue::HomArray { value, ty } => {
                Self::Array(value.iter().map(Self::capture).collect::<Result<_, _>>()?, ty.clone())
            }
            KclValue::Object {
                value,
                constrainable,
                object_kind,
                meta,
            } => Self::Object(
                Box::new(
                    value
                        .iter()
                        .map(|(key, value)| Ok((key.clone(), Self::capture(value)?)))
                        .collect::<Result<_, KclError>>()?,
                ),
                *constrainable,
                object_kind.clone(),
                meta.clone(),
            ),
            KclValue::Plane { value } => Self::Plane(Box::new(PlaneValue::capture(value))),
            KclValue::Face { value } => Self::Face(Box::new(FaceValue::capture(value))),
            KclValue::Sketch { value } => Self::Sketch(Box::new(SketchValue::capture(value)?)),
            KclValue::Solid { value } => Self::Solid(Box::new(SolidValue::capture(value)?)),
            KclValue::Segment { value } => Self::Segment(Box::new(SegmentValue::capture(value)?)),
            KclValue::TagIdentifier(value) => Self::TagIdentifier(Box::new(TagValue::capture(value)?)),
            KclValue::TagDeclarator(value) => Self::TagDeclarator(value.clone()),
            KclValue::Enum { value } => Self::Enum(
                value.checkpoint_definition().clone(),
                value.variant().to_owned(),
                value.meta().to_vec(),
            ),
            KclValue::Type {
                value: TypeDef::Enum(value),
                experimental,
                meta,
            } => Self::EnumType(value.clone(), *experimental, meta.clone()),
            KclValue::Function { value, meta } => Self::Function(Box::new(Function::capture(value)?), meta.clone()),
            KclValue::Type {
                value: TypeDef::Alias(ty),
                experimental,
                meta,
            } => Self::TypeAlias(ty.clone(), *experimental, meta.clone()),
            KclValue::Type {
                value: TypeDef::RustRepr(ty, props),
                experimental,
                meta,
            } if *props == StdFnProps::default(&props.name) => {
                Self::NativeType(ty.clone(), props.name.clone(), *experimental, meta.clone())
            }
            other @ (KclValue::SketchVar { .. }
            | KclValue::SketchConstraint { .. }
            | KclValue::GdtAnnotation { .. }
            | KclValue::BoundedEdge { .. }
            | KclValue::Helix { .. }
            | KclValue::CameraView { .. }
            | KclValue::NamedView { .. }
            | KclValue::Sheet { .. }
            | KclValue::ImportedGeometry(_)
            | KclValue::Block { .. }
            | KclValue::Type {
                value: TypeDef::RustRepr(..),
                ..
            }) => {
                return Err(KclError::internal(format!(
                    "Unsupported checkpoint value: {}",
                    other.human_friendly_type()
                )));
            }
        })
    }

    pub(in crate::execution) fn restore(self) -> Result<KclValue, KclError> {
        Ok(match self {
            Self::Number(bits, ty, meta) => KclValue::Number {
                value: f64::from_bits(bits),
                ty,
                meta,
            },
            Self::Bool(value, meta) => KclValue::Bool { value, meta },
            Self::String(value, meta) => KclValue::String { value, meta },
            Self::Uuid(value, meta) => KclValue::Uuid { value, meta },
            Self::None(value, meta) => KclValue::KclNone { value, meta },
            Self::Module(value, meta) => KclValue::Module { value, meta },
            Self::Tuple(values, meta) => KclValue::Tuple {
                value: values.into_iter().map(Self::restore).collect::<Result<_, _>>()?,
                meta,
            },
            Self::Array(values, ty) => KclValue::HomArray {
                value: values.into_iter().map(Self::restore).collect::<Result<_, _>>()?,
                ty,
            },
            Self::Object(values, constrainable, object_kind, meta) => KclValue::Object {
                value: values
                    .into_iter()
                    .map(|(key, value)| Ok((key, value.restore()?)))
                    .collect::<Result<_, KclError>>()?,
                constrainable,
                object_kind,
                meta,
            },
            Self::Plane(value) => KclValue::Plane {
                value: Box::new(value.restore()),
            },
            Self::Face(value) => KclValue::Face {
                value: Box::new(value.restore()),
            },
            Self::Sketch(value) => KclValue::Sketch {
                value: Box::new(value.restore()),
            },
            Self::Solid(value) => KclValue::Solid {
                value: Box::new(value.restore()),
            },
            Self::Segment(value) => KclValue::Segment {
                value: Box::new(value.restore()),
            },
            Self::TagIdentifier(value) => KclValue::TagIdentifier(Box::new(value.restore())),
            Self::TagDeclarator(value) => KclValue::TagDeclarator(value),
            Self::Enum(def, name, meta) => KclValue::Enum {
                value: Box::new(EnumValue::new(def, name, meta)),
            },
            Self::EnumType(def, experimental, meta) => KclValue::Type {
                value: TypeDef::Enum(def),
                experimental,
                meta,
            },
            Self::TypeAlias(ty, experimental, meta) => KclValue::Type {
                value: TypeDef::Alias(ty),
                experimental,
                meta,
            },
            Self::NativeType(ty, name, experimental, meta) => KclValue::Type {
                value: TypeDef::RustRepr(ty, StdFnProps::default(&name)),
                experimental,
                meta,
            },
            Self::Function(value, meta) => KclValue::Function {
                value: Box::new(value.restore()?),
                meta,
            },
        })
    }
}

impl PlaneValue {
    fn capture(plane: &Plane) -> Self {
        Self {
            id: plane.id,
            artifact_id: plane.artifact_id,
            object_id: plane.object_id,
            kind: plane.kind,
            info: plane.info.clone(),
            meta: plane.meta.clone(),
        }
    }

    fn restore(self) -> Plane {
        Plane {
            id: self.id,
            artifact_id: self.artifact_id,
            object_id: self.object_id,
            kind: self.kind,
            info: self.info,
            meta: self.meta,
        }
    }
}

impl FaceValue {
    fn capture(face: &Face) -> Self {
        Self {
            id: face.id,
            artifact_id: face.artifact_id,
            object_id: face.object_id,
            value: face.value.clone(),
            x_axis: face.x_axis,
            y_axis: face.y_axis,
            parent_solid: face.parent_solid.clone(),
            units: face.units,
            meta: face.meta.clone(),
        }
    }

    fn restore(self) -> Face {
        Face {
            id: self.id,
            artifact_id: self.artifact_id,
            object_id: self.object_id,
            value: self.value,
            x_axis: self.x_axis,
            y_axis: self.y_axis,
            parent_solid: self.parent_solid,
            units: self.units,
            meta: self.meta,
        }
    }
}

impl SurfaceValue {
    fn capture(surface: &SketchSurface) -> Self {
        match surface {
            SketchSurface::Plane(plane) => Self::Plane(PlaneValue::capture(plane)),
            SketchSurface::Face(face) => Self::Face(FaceValue::capture(face)),
        }
    }

    fn restore(self) -> SketchSurface {
        match self {
            Self::Plane(plane) => SketchSurface::Plane(Box::new(plane.restore())),
            Self::Face(face) => SketchSurface::Face(Box::new(face.restore())),
        }
    }
}

impl SketchValue {
    fn capture(sketch: &Sketch) -> Result<Self, KclError> {
        Ok(Self {
            id: sketch.id,
            paths: sketch.paths.clone(),
            inner_paths: sketch.inner_paths.clone(),
            surface: SurfaceValue::capture(&sketch.on),
            start: sketch.start.clone(),
            tags: sketch
                .tags
                .iter()
                .map(|(name, value)| Ok((name.clone(), TagValue::capture(value)?)))
                .collect::<Result<_, KclError>>()?,
            artifact_id: sketch.artifact_id,
            original_id: sketch.original_id,
            origin_sketch_id: sketch.origin_sketch_id,
            mirror: sketch.mirror,
            clone: sketch.clone,
            synthetic_jump_path_ids: sketch.synthetic_jump_path_ids.clone(),
            units: sketch.units,
            meta: sketch.meta.clone(),
            is_closed: sketch.is_closed,
        })
    }

    fn restore(self) -> Sketch {
        Sketch {
            id: self.id,
            paths: self.paths,
            inner_paths: self.inner_paths,
            on: self.surface.restore(),
            start: self.start,
            tags: self
                .tags
                .into_iter()
                .map(|(name, value)| (name, value.restore()))
                .collect(),
            artifact_id: self.artifact_id,
            original_id: self.original_id,
            origin_sketch_id: self.origin_sketch_id,
            mirror: self.mirror,
            clone: self.clone,
            synthetic_jump_path_ids: self.synthetic_jump_path_ids,
            units: self.units,
            meta: self.meta,
            is_closed: self.is_closed,
        }
    }
}

impl SegmentValue {
    fn capture(value: &AbstractSegment) -> Result<Self, KclError> {
        let SegmentRepr::Solved { segment } = &value.repr else {
            return Err(KclError::internal(
                "Checkpoint unsolved segments are unsupported".to_owned(),
            ));
        };
        Ok(Self {
            id: segment.id,
            object_id: segment.object_id,
            kind: segment.kind.clone(),
            surface: SurfaceValue::capture(&segment.surface),
            sketch_id: segment.sketch_id,
            sketch: segment.sketch.as_deref().map(SketchValue::capture).transpose()?,
            node_path: segment.node_path.clone(),
            tag: segment.tag.as_ref().map(TagValue::capture).transpose()?,
            meta: segment.meta.clone(),
            value_meta: value.meta.clone(),
        })
    }

    fn restore(self) -> AbstractSegment {
        AbstractSegment {
            repr: SegmentRepr::Solved {
                segment: Box::new(Segment {
                    id: self.id,
                    object_id: self.object_id,
                    kind: self.kind,
                    surface: self.surface.restore(),
                    sketch_id: self.sketch_id,
                    sketch: self.sketch.map(|sketch| Arc::new(sketch.restore())),
                    tag: self.tag.map(TagValue::restore),
                    node_path: self.node_path,
                    meta: self.meta,
                }),
            },
            meta: self.value_meta,
        }
    }
}

impl SolidValue {
    fn capture(solid: &Solid) -> Result<Self, KclError> {
        let creator = match &solid.creator {
            SolidCreator::Sketch(sketch) => CreatorValue::Sketch(SketchValue::capture(sketch)?),
            SolidCreator::Face(face) => CreatorValue::Face {
                face_id: face.face_id,
                solid_id: face.solid_id,
                sketch: SketchValue::capture(&face.sketch)?,
            },
            SolidCreator::Edge(edge) => CreatorValue::Edge(edge.clone()),
            SolidCreator::Procedural => CreatorValue::Procedural,
        };
        Ok(Self {
            creator,
            faces: solid
                .faces
                .iter()
                .map(|(name, tag)| Ok((name.clone(), TagValue::capture(tag)?)))
                .collect::<Result<_, KclError>>()?,
            id: solid.id,
            value_id: solid.value_id,
            topology_id: solid.topology_id,
            tag_update_source_artifact_id: solid.tag_update_source_artifact_id,
            pattern_source_artifact_id: solid.pattern_source_artifact_id,
            best_guess_body_type: solid.best_guess_body_type,
            artifact_id: solid.artifact_id,
            value: solid.value.clone(),
            start_cap_id: solid.start_cap_id,
            end_cap_id: solid.end_cap_id,
            edge_cuts: solid.edge_cuts.clone(),
            pending_edge_cut_ids: solid.pending_edge_cut_ids.clone(),
            units: solid.units,
            sectional: solid.sectional,
            meta: solid.meta.clone(),
        })
    }

    fn restore(self) -> Solid {
        Solid {
            creator: match self.creator {
                CreatorValue::Sketch(sketch) => SolidCreator::Sketch(sketch.restore()),
                CreatorValue::Face {
                    face_id,
                    solid_id,
                    sketch,
                } => SolidCreator::Face(CreatorFace {
                    face_id,
                    solid_id,
                    sketch: sketch.restore(),
                }),
                CreatorValue::Edge(edge) => SolidCreator::Edge(edge),
                CreatorValue::Procedural => SolidCreator::Procedural,
            },
            faces: self
                .faces
                .into_iter()
                .map(|(name, tag)| (name, tag.restore()))
                .collect(),
            id: self.id,
            value_id: self.value_id,
            topology_id: self.topology_id,
            tag_update_source_artifact_id: self.tag_update_source_artifact_id,
            pattern_source_artifact_id: self.pattern_source_artifact_id,
            best_guess_body_type: self.best_guess_body_type,
            artifact_id: self.artifact_id,
            value: self.value,
            start_cap_id: self.start_cap_id,
            end_cap_id: self.end_cap_id,
            edge_cuts: self.edge_cuts,
            pending_edge_cut_ids: self.pending_edge_cut_ids,
            units: self.units,
            sectional: self.sectional,
            meta: self.meta,
        }
    }
}

impl TagValue {
    fn capture(tag: &TagIdentifier) -> Result<Self, KclError> {
        let info = tag
            .info
            .iter()
            .map(|(epoch, info)| {
                let geometry = match &info.geometry {
                    Geometry::Sketch(sketch) => TagGeometry::Sketch(Box::new(SketchValue::capture(sketch)?)),
                    Geometry::Solid(solid) => TagGeometry::Solid(Box::new(SolidValue::capture(solid)?)),
                };
                Ok((
                    *epoch,
                    TagInfo {
                        id: info.id,
                        geometry,
                        path: info.path.clone(),
                        surface: info.surface.clone(),
                    },
                ))
            })
            .collect::<Result<_, KclError>>()?;
        Ok(Self {
            value: tag.value.clone(),
            info,
            meta: tag.meta.clone(),
        })
    }

    fn restore(self) -> TagIdentifier {
        TagIdentifier {
            value: self.value,
            info: self
                .info
                .into_iter()
                .map(|(epoch, info)| {
                    (
                        epoch,
                        TagEngineInfo {
                            id: info.id,
                            geometry: match info.geometry {
                                TagGeometry::Sketch(sketch) => Geometry::Sketch(sketch.restore()),
                                TagGeometry::Solid(solid) => Geometry::Solid(solid.restore()),
                            },
                            path: info.path,
                            surface: info.surface,
                        },
                    )
                })
                .collect(),
            meta: self.meta,
        }
    }
}

fn builtin(name: &str) -> Result<(crate::std::StdFn, StdFnProps), KclError> {
    let qualified = name
        .strip_prefix("std::")
        .ok_or_else(|| KclError::internal(format!("Invalid checkpoint builtin: {name}")))?;
    let (module, function) = qualified.rsplit_once("::").unwrap_or(("prelude", qualified));
    crate::std::std_fn(module, function)
}

impl Function {
    fn capture(function: &FunctionSource) -> Result<Self, KclError> {
        let invalid = || KclError::internal("Unsupported checkpoint function properties".to_owned());
        let body = match function.body {
            FunctionBody::Rust(_) => {
                let props = function.std_props.as_ref().ok_or_else(invalid)?;
                if builtin(&props.name)?.1 != *props {
                    return Err(invalid());
                }
                Body::Builtin(props.name.clone())
            }
            FunctionBody::Kcl(environment) => {
                if let Some(props) = &function.std_props
                    && *props != StdFnProps::default(&props.name)
                {
                    return Err(invalid());
                }
                Body::Kcl(
                    CheckpointEnvironmentRef(environment),
                    function.std_props.as_ref().map(|props| props.name.clone()),
                )
            }
        };
        Ok(Self {
            input_arg: function.input_arg.clone(),
            resolved_input_ty: function.resolved_input_ty.clone(),
            named_args: function.named_args.clone(),
            return_type: function.return_type.clone(),
            resolved_return_ty: function.resolved_return_ty.clone(),
            deprecated: function.deprecated,
            deprecated_since: function.deprecated_since.clone(),
            experimental: function.experimental,
            include_in_feature_tree: function.include_in_feature_tree,
            body,
            ast: function.ast.clone(),
        })
    }

    fn restore(self) -> Result<FunctionSource, KclError> {
        let (body, std_props) = match self.body {
            Body::Builtin(name) => {
                let (function, props) = builtin(&name)?;
                (FunctionBody::Rust(function), Some(props))
            }
            Body::Kcl(environment, name) => (
                FunctionBody::Kcl(environment.0),
                name.map(|name| StdFnProps::default(&name)),
            ),
        };
        Ok(FunctionSource {
            input_arg: self.input_arg,
            resolved_input_ty: self.resolved_input_ty,
            named_args: self.named_args,
            return_type: self.return_type,
            resolved_return_ty: self.resolved_return_ty,
            deprecated: self.deprecated,
            deprecated_since: self.deprecated_since,
            experimental: self.experimental,
            include_in_feature_tree: self.include_in_feature_tree,
            body,
            std_props,
            ast: self.ast,
        })
    }
}
