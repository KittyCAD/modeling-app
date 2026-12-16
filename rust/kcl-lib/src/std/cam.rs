//! Resolve the face in this execution. Only the CAM consumer plans motion.
use crate::errors::KclError;
use crate::errors::KclErrorDetails;
use crate::execution::ExecState;
use crate::execution::KclValue;
use crate::execution::types::RuntimeType;
use crate::std::Args;

pub async fn facing(exec_state: &mut ExecState, args: Args) -> Result<KclValue, KclError> {
    let face: KclValue = args.get_unlabeled_kw_arg("face", &RuntimeType::any(), exec_state)?;
    let face_id = match face {
        KclValue::Face { value } => value.id,
        KclValue::Uuid { value, .. } => value,
        KclValue::TagIdentifier(tag) => args.get_adjacent_face_to_tag(exec_state, &tag, true).await?,
        _ => {
            return Err(KclError::new_type(KclErrorDetails::new(
                "Facing requires a face, face UUID, or face tag".to_owned(),
                vec![args.source_range],
            )));
        }
    };
    // The nominal Motion signature currently admits only SCurve.
    Ok(KclValue::CamFacing {
        value: kcl_api::Facing {
            face_id,
            motion: kcl_api::FacingMotion::SCurve,
        },
        meta: vec![args.source_range.into()],
    })
}

#[cfg(test)]
mod tests {
    use crate::execution::parse_execute;

    #[tokio::test(flavor = "multi_thread")]
    async fn facing_survives_an_unassigned_call() {
        let out = parse_execute(
            r#"@settings(kclVersion = 3.0, experimentalFeatures = allow)
profile = sketch(on = XY) {
  rim = circle(start = [var 10mm, var 0mm], center = [var 0mm, var 0mm])
}
part = extrude(region(segments = [profile.rim]), length = 3mm, tagEnd = $top)
cam::facing(top, motion = cam::Motion::SCurve)
"#,
        )
        .await
        .expect("facing executes without a planner");
        assert!(
            out.root_operations()
                .iter()
                .any(|op| matches!(op, kcl_api::Operation::StdLibCall { facing: Some(_), .. }))
        );
    }
}
