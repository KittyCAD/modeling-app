//! Standard library face helpers.

use kcl_api::SourceRef;
use uuid::Uuid;

use super::sketch::FaceTag;
use crate::errors::KclError;
use crate::errors::KclErrorDetails;
use crate::execution::ExecState;
use crate::execution::Face;
use crate::execution::FaceParentSolid;
use crate::execution::KclValue;
use crate::execution::Segment;
use crate::execution::Solid;
use crate::execution::types::RuntimeType;
use crate::std::Args;

const SEGMENT_MUST_HAVE_TAG_ERROR: &str =
    "Face specifier must have a tag. For sketch block segments, assign the segment to a variable.";

/// Specifies a face of a `Solid` by tag, segment, or resolved geometry.
pub(crate) enum FaceSpecifier {
    FaceTag(FaceTag),
    Segment(Box<Segment>),
    Resolved(Box<Face>),
}

impl FaceSpecifier {
    /// Gets the tag name of the face specifier, if it has one. This may return
    /// the fake tag names "start" or "end" when the face specifier is `START`
    /// or `END`.
    fn tag_name(&self) -> Option<String> {
        match self {
            FaceSpecifier::FaceTag(face_tag) => Some(face_tag.to_string()),
            FaceSpecifier::Segment(segment) => segment.tag.as_ref().map(|tag| tag.to_string()),
            FaceSpecifier::Resolved(face) => Some(face.value.clone()),
        }
    }

    pub(super) async fn face_id(
        &self,
        solid: &Solid,
        exec_state: &mut ExecState,
        args: &Args,
        must_be_planar: bool,
    ) -> Result<Uuid, KclError> {
        match self {
            FaceSpecifier::FaceTag(face_tag) => face_tag.get_face_id(solid, exec_state, args, must_be_planar).await,
            FaceSpecifier::Resolved(face) => {
                if face.parent_solid.solid_id != solid.id {
                    return Err(KclError::new_semantic(KclErrorDetails::new(
                        "The selected face belongs to a different solid.".to_owned(),
                        vec![args.source_range],
                    )));
                }
                Ok(face.id)
            }
            FaceSpecifier::Segment(segment) => {
                let tag_id = segment.tag.as_ref().ok_or_else(|| {
                    KclError::new_semantic(KclErrorDetails::new(
                        SEGMENT_MUST_HAVE_TAG_ERROR.to_owned(),
                        vec![args.source_range],
                    ))
                })?;
                args.get_adjacent_face_to_tag(exec_state, tag_id, must_be_planar).await
            }
        }
    }
}

/// Face of a given solid.
pub async fn face_of(exec_state: &mut ExecState, args: Args) -> Result<KclValue, KclError> {
    let solid = args.get_unlabeled_kw_arg("solid", &RuntimeType::solid(), exec_state)?;
    let face = args.get_kw_arg("face", &RuntimeType::tagged_face_or_segment(), exec_state)?;

    let face = make_face(solid, face, exec_state, &args).await?;

    Ok(KclValue::Face { value: face })
}

pub(super) async fn make_face(
    solid: Box<Solid>,
    face: FaceSpecifier,
    exec_state: &mut ExecState,
    args: &Args,
) -> Result<Box<Face>, KclError> {
    let Some(tag_name) = face.tag_name() else {
        return Err(KclError::new_semantic(KclErrorDetails::new(
            SEGMENT_MUST_HAVE_TAG_ERROR.to_owned(),
            vec![args.source_range],
        )));
    };
    let extrude_plane_id = face.face_id(&solid, exec_state, args, true).await?;
    face_for_id(&solid, extrude_plane_id, tag_name, exec_state, args)
}

pub(super) fn face_for_id(
    solid: &Solid,
    face_id: Uuid,
    name: String,
    exec_state: &mut ExecState,
    args: &Args,
) -> Result<Box<Face>, KclError> {
    let [x_axis, y_axis] = solid
        .sketch()
        .map(|sketch| [sketch.on.x_axis(), sketch.on.y_axis()])
        .or_else(|| exec_state.face_reference_axes(solid, face_id))
        .ok_or_else(|| {
            KclError::new_type(KclErrorDetails::new(
                "This solid was created without a sketch, so its face axes are unavailable.".to_owned(),
                vec![args.source_range],
            ))
        })?;

    let object_id = exec_state.next_object_id();
    let face_object = kcl_api::Object {
        id: object_id,
        kind: kcl_api::ObjectKind::Face(kcl_api::Face { id: object_id }),
        label: Default::default(),
        comments: Default::default(),
        artifact_id: face_id.into(),
        source: SourceRef::new(args.source_range, args.node_path.clone()),
    };
    exec_state.add_scene_object(face_object, args.source_range);

    Ok(Box::new(Face {
        id: face_id,
        artifact_id: face_id.into(),
        object_id,
        value: name,
        x_axis,
        y_axis,
        units: solid.units,
        parent_solid: FaceParentSolid::from(solid),
        meta: vec![args.source_range.into()],
    }))
}
