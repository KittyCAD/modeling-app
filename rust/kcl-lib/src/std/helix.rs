//! Standard library helices.

use anyhow::Result;
use kcmc::ModelingCmd;
use kcmc::each_cmd as mcmd;
use kcmc::length_unit::LengthUnit;
use kcmc::shared::Angle;
use kittycad_modeling_cmds::shared::BodyType;
use kittycad_modeling_cmds::shared::Point3d;
use kittycad_modeling_cmds::{self as kcmc};

use super::args::FromKclValue;
use super::args::TyF64;
use crate::errors::KclError;
use crate::errors::KclErrorDetails;
use crate::execution::ExecState;
use crate::execution::ExtrudeSurface;
use crate::execution::Helix as HelixValue;
use crate::execution::KclValue;
use crate::execution::ModelingCmdMeta;
use crate::execution::Path;
use crate::execution::Solid;
use crate::execution::SolidCreator;
use crate::execution::types::RuntimeType;
use crate::std::Args;
use crate::std::axis_or_reference::Axis3dOrEdgeReference;
use crate::std::edge;

/// Create a helix.
pub async fn helix(exec_state: &mut ExecState, args: Args) -> Result<KclValue, KclError> {
    let angle_start: TyF64 = args.get_kw_arg("angleStart", &RuntimeType::degrees(), exec_state)?;
    let revolutions: TyF64 = args.get_kw_arg("revolutions", &RuntimeType::count(), exec_state)?;
    let ccw = args.get_kw_arg_opt("ccw", &RuntimeType::bool(), exec_state)?;
    let radius: Option<TyF64> = args.get_kw_arg_opt("radius", &RuntimeType::length(), exec_state)?;
    // axis accepts: (1) Edge or Axis3d (legacy), or (2) an object with sideFaces (edge reference payload)
    let axis_value: Option<KclValue> = args.get_kw_arg_opt("axis", &RuntimeType::any(), exec_state)?;
    let axis: Option<Axis3dOrEdgeReference> = if let Some(axis_val) = axis_value {
        crate::std::axis_or_reference::check_draft_construction_edge(&axis_val, exec_state, &args, "helix axis")?;
        exec_state.defer_axis(args.source_range, "helix", &axis_val);
        if edge::is_edge_specifier_object(&axis_val) {
            let spec = edge::parse_edge_specifier_value(&axis_val, &args)?;
            let edge_reference =
                edge::resolve_edge_specifier_with_adjacent_faces_or_tag_ids(&spec, exec_state, &args).await?;
            Some(Axis3dOrEdgeReference::EdgeSpecifier(edge_reference))
        } else {
            let maybe_axis = Axis3dOrEdgeReference::from_kcl_val(&axis_val);
            let axis = maybe_axis.ok_or_else(|| {
                KclError::new_type(KclErrorDetails::new(
                    "axis must be an Edge, Axis3d, Segment, or an object with 'sideFaces' (edge reference)".to_owned(),
                    vec![args.source_range],
                ))
            })?;
            Some(axis)
        }
    } else {
        None
    };
    let length: Option<TyF64> = args.get_kw_arg_opt("length", &RuntimeType::length(), exec_state)?;
    let cylinder: Option<Solid> = args.get_kw_arg_opt("cylinder", &RuntimeType::solid(), exec_state)?;

    // Make sure we have a radius if we don't have a cylinder.
    if radius.is_none() && cylinder.is_none() {
        return Err(KclError::new_semantic(crate::errors::KclErrorDetails::new(
            "Radius is required when creating a helix without a cylinder.".to_string(),
            vec![args.source_range],
        )));
    }

    // Make sure we don't have a radius if we have a cylinder.
    if radius.is_some() && cylinder.is_some() {
        return Err(KclError::new_semantic(crate::errors::KclErrorDetails::new(
            "Radius is not allowed when creating a helix with a cylinder.".to_string(),
            vec![args.source_range],
        )));
    }

    // Make sure we have an axis if we don't have a cylinder.
    if axis.is_none() && cylinder.is_none() {
        return Err(KclError::new_semantic(crate::errors::KclErrorDetails::new(
            "Axis is required when creating a helix without a cylinder.".to_string(),
            vec![args.source_range],
        )));
    }

    // Make sure we don't have an axis if we have a cylinder.
    if axis.is_some() && cylinder.is_some() {
        return Err(KclError::new_semantic(crate::errors::KclErrorDetails::new(
            "Axis is not allowed when creating a helix with a cylinder.".to_string(),
            vec![args.source_range],
        )));
    }

    // Make sure we have a radius if we have an axis.
    if radius.is_none() && axis.is_some() {
        return Err(KclError::new_semantic(crate::errors::KclErrorDetails::new(
            "Radius is required when creating a helix around an axis.".to_string(),
            vec![args.source_range],
        )));
    }

    // Make sure we have an axis if we have a radius.
    if axis.is_none() && radius.is_some() {
        return Err(KclError::new_semantic(crate::errors::KclErrorDetails::new(
            "Axis is required when creating a helix around an axis.".to_string(),
            vec![args.source_range],
        )));
    }

    if matches!(axis.as_ref(), Some(Axis3dOrEdgeReference::Axis { .. })) && length.is_none() {
        return Err(KclError::new_semantic(crate::errors::KclErrorDetails::new(
            "Length is required when creating a helix around an axis.".to_string(),
            vec![args.source_range],
        )));
    }

    if exec_state.is_validating_draft()
        && (revolutions.n.abs() <= super::DEFAULT_TOLERANCE_MM
            || revolutions.n > 12_000.0
            || (cylinder.is_none()
                && radius
                    .as_ref()
                    .is_some_and(|value| value.unwrap_to_mm().abs() <= super::DEFAULT_TOLERANCE_MM))
            || (matches!(axis, Some(Axis3dOrEdgeReference::Axis { .. }))
                && length
                    .as_ref()
                    .is_some_and(|value| value.unwrap_to_mm().abs() <= super::DEFAULT_TOLERANCE_MM)))
    {
        return Err(KclError::new_semantic(KclErrorDetails::new(
            "Helix radius and explicit-axis length must be nonzero, and revolutions must be nonzero and at most 12000 while editing".to_owned(),
            vec![args.source_range],
        )));
    }
    if exec_state.is_validating_draft()
        && let Some(solid) = &cylinder
        && !(solid.best_guess_body_type == Some(BodyType::Solid)
            && matches!(&solid.creator, SolidCreator::Sketch(sketch) if sketch.paths.len() == 1 && matches!(sketch.paths[0], Path::Circle { .. }))
            && solid
                .value
                .iter()
                .any(|surface| matches!(surface, ExtrudeSurface::ExtrudeArc(_))))
    {
        exec_state.mark_unverified_geometry();
    }

    let value = inner_helix(
        revolutions.n,
        angle_start.n,
        ccw,
        radius,
        axis,
        length,
        cylinder,
        exec_state,
        args,
    )
    .await?;
    Ok(KclValue::Helix { value })
}

#[allow(clippy::too_many_arguments)]
async fn inner_helix(
    revolutions: f64,
    angle_start: f64,
    ccw: Option<bool>,
    radius: Option<TyF64>,
    axis: Option<Axis3dOrEdgeReference>,
    length: Option<TyF64>,
    cylinder: Option<Solid>,
    exec_state: &mut ExecState,
    args: Args,
) -> Result<Box<HelixValue>, KclError> {
    let id = exec_state.next_uuid();

    let helix_result = Box::new(HelixValue {
        value: id,
        artifact_id: id.into(),
        revolutions,
        angle_start,
        cylinder_id: cylinder.as_ref().map(|c| c.id),
        ccw: ccw.unwrap_or(false),
        units: exec_state.length_unit(),
        meta: vec![args.source_range.into()],
    });

    if args.ctx.no_engine_commands().await {
        if let Some(Axis3dOrEdgeReference::Edge(edge)) = &axis {
            edge.get_engine_id(exec_state, &args)?;
        }
        return Ok(helix_result);
    }

    if let Some(cylinder) = cylinder {
        let cmd = if let Some(length) = length {
            mcmd::EntityMakeHelix::builder()
                .cylinder_id(cylinder.id)
                .is_clockwise(!helix_result.ccw)
                .revolutions(revolutions)
                .start_angle(Angle::from_degrees(angle_start))
                .length(LengthUnit(length.unwrap_to_mm()))
                .build()
        } else {
            mcmd::EntityMakeHelix::builder()
                .cylinder_id(cylinder.id)
                .is_clockwise(!helix_result.ccw)
                .revolutions(revolutions)
                .start_angle(Angle::from_degrees(angle_start))
                .build()
        };
        exec_state
            .batch_modeling_cmd(
                ModelingCmdMeta::from_args_id(exec_state, &args, id),
                ModelingCmd::from(cmd),
            )
            .await?;
    } else if let (Some(axis), Some(radius)) = (axis, radius) {
        match axis {
            Axis3dOrEdgeReference::Axis { direction, origin } => {
                // Make sure they gave us a length.
                let Some(length) = length else {
                    return Err(KclError::new_semantic(KclErrorDetails::new(
                        "Length is required when creating a helix around an axis.".to_owned(),
                        vec![args.source_range],
                    )));
                };

                exec_state
                    .batch_modeling_cmd(
                        ModelingCmdMeta::from_args_id(exec_state, &args, id),
                        ModelingCmd::from(
                            mcmd::EntityMakeHelixFromParams::builder()
                                .radius(LengthUnit(radius.unwrap_to_mm()))
                                .is_clockwise(!helix_result.ccw)
                                .length(LengthUnit(length.unwrap_to_mm()))
                                .revolutions(revolutions)
                                .start_angle(Angle::from_degrees(angle_start))
                                .axis(Point3d {
                                    x: direction[0].unwrap_to_mm(),
                                    y: direction[1].unwrap_to_mm(),
                                    z: direction[2].unwrap_to_mm(),
                                })
                                .center(Point3d {
                                    x: LengthUnit(origin[0].unwrap_to_mm()),
                                    y: LengthUnit(origin[1].unwrap_to_mm()),
                                    z: LengthUnit(origin[2].unwrap_to_mm()),
                                })
                                .build(),
                        ),
                    )
                    .await?;
            }
            Axis3dOrEdgeReference::Edge(edge) => {
                let edge_id = edge.get_engine_id(exec_state, &args)?;
                let source_range = args
                    .labeled
                    .get("axis")
                    .map(|arg| arg.source_range)
                    .unwrap_or(args.source_range);
                edge::record_refactor_meta_for_consumed_edge(exec_state, edge_id, source_range, &args).await;

                // For backwards compatibility, use edge_id directly instead of querying for EdgeReference
                let cmd = if let Some(length) = length {
                    mcmd::EntityMakeHelixFromEdge::builder()
                        .radius(LengthUnit(radius.unwrap_to_mm()))
                        .is_clockwise(!helix_result.ccw)
                        .revolutions(revolutions)
                        .start_angle(Angle::from_degrees(angle_start))
                        .edge_id(edge_id)
                        .length(LengthUnit(length.unwrap_to_mm()))
                        .build()
                } else {
                    mcmd::EntityMakeHelixFromEdge::builder()
                        .radius(LengthUnit(radius.unwrap_to_mm()))
                        .is_clockwise(!helix_result.ccw)
                        .revolutions(revolutions)
                        .start_angle(Angle::from_degrees(angle_start))
                        .edge_id(edge_id)
                        .build()
                };
                exec_state
                    .batch_modeling_cmd(
                        ModelingCmdMeta::from_args_id(exec_state, &args, id),
                        ModelingCmd::from(cmd),
                    )
                    .await?;
            }
            Axis3dOrEdgeReference::EdgeSpecifier(edge_ref) => {
                // New API: use EdgeReference directly
                let cmd = if let Some(length) = length {
                    mcmd::EntityMakeHelixFromEdge::builder()
                        .radius(LengthUnit(radius.unwrap_to_mm()))
                        .is_clockwise(!helix_result.ccw)
                        .revolutions(revolutions)
                        .start_angle(Angle::from_degrees(angle_start))
                        .edge_reference(edge_ref.clone())
                        .length(LengthUnit(length.unwrap_to_mm()))
                        .build()
                } else {
                    mcmd::EntityMakeHelixFromEdge::builder()
                        .radius(LengthUnit(radius.unwrap_to_mm()))
                        .is_clockwise(!helix_result.ccw)
                        .revolutions(revolutions)
                        .start_angle(Angle::from_degrees(angle_start))
                        .edge_reference(edge_ref.clone())
                        .build()
                };
                exec_state
                    .batch_modeling_cmd(
                        ModelingCmdMeta::from_args_id(exec_state, &args, id),
                        ModelingCmd::from(cmd),
                    )
                    .await?;
            }
        };
    }

    Ok(helix_result)
}

#[cfg(test)]
mod tests {
    use crate::ExecutorContext;
    use crate::KclError;
    use crate::MockConfig;
    use crate::Program;

    #[tokio::test(flavor = "multi_thread")]
    async fn helix_rejects_invalid_axis_with_cylinder() {
        for bad in ["1mm + 1deg", "1deg", "1_"] {
            for axis in [
                format!("{{direction = [{bad}, 0, 1], origin = [0mm, 0mm, 0mm]}}"),
                format!("{{direction = [0, 0, 1], origin = [{bad}, 0mm, 0mm]}}"),
            ] {
                let code = format!(
                    r#"@settings(kclVersion = 2.0)
profile = startSketchOn(XY) |> circle(center = [0mm, 0mm], radius = 5mm)
cylinder = extrude(profile, length = 10mm)
spring = helix(cylinder = cylinder, revolutions = 2, angleStart = 0deg,
               length = 10mm, axis = {axis})
"#
                );
                let program = Program::parse_no_errs(&code).unwrap();
                let ctx = ExecutorContext::new_mock(None).await;
                let outcome = ctx.run_mock(&program, &MockConfig::default()).await;
                ctx.close().await;

                let err = outcome.expect_err("A supplied invalid axis must not be ignored").error;
                assert!(matches!(err, KclError::Type { .. }), "{err:?}");
                assert!(err.message().contains("axis must be"), "{err:?}");
            }
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn helix_allows_cylinder_without_axis() {
        let code = r#"@settings(kclVersion = 2.0)
profile = startSketchOn(XY) |> circle(center = [0mm, 0mm], radius = 5mm)
cylinder = extrude(profile, length = 10mm)
spring = helix(cylinder = cylinder, revolutions = 2, angleStart = 0deg, length = 10mm)
"#;
        let program = Program::parse_no_errs(code).unwrap();
        let ctx = ExecutorContext::new_mock(None).await;
        let outcome = ctx.run_mock(&program, &MockConfig::default()).await;
        ctx.close().await;
        outcome.expect("A cylinder helix may omit the axis");
    }
}
