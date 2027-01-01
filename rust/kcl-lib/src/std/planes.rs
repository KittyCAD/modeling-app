//! Standard library plane helpers.

use kcl_api::SourceRef;
use kcl_api::UnitLength;
use kcmc::ModelingCmd;
use kcmc::each_cmd as mcmd;
use kcmc::length_unit::LengthUnit;
use kcmc::shared::Color;
use kittycad_modeling_cmds::ok_response::OkModelingCmdResponse;
use kittycad_modeling_cmds::websocket::OkWebSocketResponseData;
use kittycad_modeling_cmds::{self as kcmc};

use super::args::TyF64;
use super::sketch::PlaneData;
use crate::errors::KclError;
use crate::errors::KclErrorDetails;
use crate::execution::ArtifactId;
use crate::execution::ExecState;
use crate::execution::KclValue;
use crate::execution::Metadata;
use crate::execution::ModelingCmdMeta;
use crate::execution::Plane;
use crate::execution::PlaneInfo;
use crate::execution::PlaneKind;
use crate::execution::types::RuntimeType;
use crate::std::Args;
use crate::std::faces::FaceSpecifier;

/// Find the plane of a given face.
pub async fn plane_of(exec_state: &mut ExecState, args: Args) -> Result<KclValue, KclError> {
    let solid = args.get_unlabeled_kw_arg("solid", &RuntimeType::solid(), exec_state)?;
    let face = args.get_kw_arg("face", &RuntimeType::tagged_face_or_segment(), exec_state)?;

    inner_plane_of(solid, face, exec_state, &args)
        .await
        .map(Box::new)
        .map(|value| KclValue::Plane { value })
}

pub(crate) async fn inner_plane_of(
    solid: crate::execution::Solid,
    face: FaceSpecifier,
    exec_state: &mut ExecState,
    args: &Args,
) -> Result<Plane, KclError> {
    let plane_id = exec_state.id_generator().next_uuid();

    if args.ctx.no_engine_commands().await {
        exec_state.mark_estimated_geometry();
        exec_state.err(crate::CompilationIssue {
            source_range: args.source_range,
            message: "The editor uses a placeholder plane during analysis. The modeling engine determines the face's actual plane when the model runs.".to_owned(),
            suggestion: None,
            severity: crate::errors::Severity::Warning,
            tag: crate::errors::Tag::None,
        });
        return Ok(Plane {
            artifact_id: plane_id.into(),
            id: plane_id,
            // Engine doesn't know about the ID we created, so set this to
            // uninitialized.
            object_id: None,
            kind: PlaneKind::Custom,
            info: crate::execution::PlaneInfo {
                origin: crate::execution::Point3d {
                    x: 0.0,
                    y: 0.0,
                    z: 0.0,
                    units: Some(UnitLength::Millimeters),
                },
                x_axis: crate::execution::Point3d {
                    x: 1.0,
                    y: 0.0,
                    z: 0.0,
                    units: None,
                },
                y_axis: crate::execution::Point3d {
                    x: 0.0,
                    y: 1.0,
                    z: 0.0,
                    units: None,
                },
                z_axis: crate::execution::Point3d {
                    x: 0.0,
                    y: 0.0,
                    z: 1.0,
                    units: None,
                },
            },
            meta: vec![Metadata {
                source_range: args.source_range,
            }],
        });
    }

    // Flush the batch for our fillets/chamfers if there are any.
    exec_state
        .flush_batch_for_solids(
            ModelingCmdMeta::from_args(exec_state, args),
            std::slice::from_ref(&solid),
        )
        .await?;

    // Query the engine to learn what plane, if any, this face is on.
    let face_id = face.face_id(&solid, exec_state, args, true).await?;
    let meta = ModelingCmdMeta::from_args_id(exec_state, args, plane_id);
    let cmd = ModelingCmd::FaceIsPlanar(mcmd::FaceIsPlanar::builder().object_id(face_id).build());
    let plane_resp = exec_state.send_modeling_cmd(meta, cmd).await?;
    let OkWebSocketResponseData::Modeling {
        modeling_response: OkModelingCmdResponse::FaceIsPlanar(planar),
    } = plane_resp
    else {
        return Err(KclError::new_semantic(KclErrorDetails::new(
            format!(
                "Engine returned invalid response, it should have returned FaceIsPlanar but it returned {plane_resp:#?}"
            ),
            vec![args.source_range],
        )));
    };

    // Destructure engine's response to check if the face was on a plane.
    let not_planar: Result<_, KclError> = Err(KclError::new_semantic(KclErrorDetails::new(
        "The face you provided doesn't lie on any plane. It might be curved.".to_owned(),
        vec![args.source_range],
    )));
    let Some(x_axis) = planar.x_axis else { return not_planar };
    let Some(y_axis) = planar.y_axis else { return not_planar };
    let Some(z_axis) = planar.z_axis else { return not_planar };
    let Some(origin) = planar.origin else { return not_planar };

    // Engine always returns measurements in mm.
    let engine_units = Some(UnitLength::Millimeters);
    let x_axis = crate::execution::Point3d {
        x: x_axis.x,
        y: x_axis.y,
        z: x_axis.z,
        units: engine_units,
    };
    let y_axis = crate::execution::Point3d {
        x: y_axis.x,
        y: y_axis.y,
        z: y_axis.z,
        units: engine_units,
    };
    let z_axis = crate::execution::Point3d {
        x: z_axis.x,
        y: z_axis.y,
        z: z_axis.z,
        units: engine_units,
    };
    let origin = crate::execution::Point3d {
        x: origin.x.0,
        y: origin.y.0,
        z: origin.z.0,
        units: engine_units,
    };

    // Planes should always be right-handed, but due to an engine bug sometimes they're not.
    // Test for right-handedness: cross(X,Y) is Z
    let plane_info = crate::execution::PlaneInfo {
        origin,
        x_axis,
        y_axis,
        z_axis,
    };
    let plane_info = plane_info.make_right_handed();

    let plane_object_id = exec_state.next_object_id();
    let plane_object = kcl_api::Object {
        id: plane_object_id,
        kind: kcl_api::ObjectKind::Plane(kcl_api::Plane::Object(plane_object_id)),
        label: Default::default(),
        comments: Default::default(),
        artifact_id: ArtifactId::new(plane_id),
        source: SourceRef::new(args.source_range, args.node_path.clone()),
    };
    exec_state.add_scene_object(plane_object, args.source_range);

    Ok(Plane {
        artifact_id: plane_id.into(),
        id: plane_id,
        object_id: Some(plane_object_id),
        kind: PlaneKind::Custom,
        info: plane_info,
        meta: vec![Metadata {
            source_range: args.source_range,
        }],
    })
}

/// Offset a plane by a distance along its normal.
pub async fn offset_plane(exec_state: &mut ExecState, args: Args) -> Result<KclValue, KclError> {
    let std_plane = args.get_unlabeled_kw_arg("plane", &RuntimeType::plane(), exec_state)?;
    let offset: TyF64 = args.get_kw_arg("offset", &RuntimeType::length(), exec_state)?;
    let plane = inner_offset_plane(std_plane, offset, exec_state, &args).await?;
    Ok(KclValue::Plane { value: Box::new(plane) })
}

async fn inner_offset_plane(
    plane: PlaneData,
    offset: TyF64,
    exec_state: &mut ExecState,
    args: &Args,
) -> Result<Plane, KclError> {
    let mut info = PlaneInfo::try_from(plane)?;

    // The axes are unit vectors, but their cross product only has unit length
    // when they are perpendicular, so normalize it. Parallel axes give a zero
    // vector, which is left as is rather than turned into NaN.
    let mut normal = info.x_axis.axes_cross_product(&info.y_axis);
    if !normal.is_zero() {
        normal = normal.normalize();
    }
    info.origin += normal * offset.unwrap_to_length_units(info.origin.units.unwrap_or(UnitLength::Millimeters));

    let id = exec_state.next_uuid();
    let mut plane = Plane {
        id,
        artifact_id: id.into(),
        object_id: None,
        kind: PlaneKind::Custom,
        info,
        meta: vec![Metadata {
            source_range: args.source_range,
        }],
    };
    make_offset_plane_in_engine(&mut plane, exec_state, args).await?;

    Ok(plane)
}

// Engine-side effectful creation of an actual plane object.
// offset planes are shown by default, and hidden by default if they
// are used as a sketch plane. That hiding command is sent within create_sketch.
async fn make_offset_plane_in_engine(
    plane: &mut Plane,
    exec_state: &mut ExecState,
    args: &Args,
) -> Result<(), KclError> {
    let plane_object_id = exec_state.next_object_id();
    let plane_object = kcl_api::Object {
        id: plane_object_id,
        kind: kcl_api::ObjectKind::Plane(kcl_api::Plane::Object(plane_object_id)),
        label: Default::default(),
        comments: Default::default(),
        artifact_id: plane.artifact_id,
        source: SourceRef::new(args.source_range, args.node_path.clone()),
    };
    exec_state.add_scene_object(plane_object, args.source_range);

    // Create new default planes.
    let default_size = 100.0;
    let color = Color::from_rgba(0.6, 0.6, 0.6, 0.3);

    let meta = ModelingCmdMeta::from_args_id(exec_state, args, plane.id);
    exec_state
        .batch_modeling_cmd(
            meta,
            ModelingCmd::from(
                mcmd::MakePlane::builder()
                    .clobber(false)
                    .origin(plane.info.origin.into())
                    .size(LengthUnit(default_size))
                    .x_axis(plane.info.x_axis.into())
                    .y_axis(plane.info.y_axis.into())
                    .hide(false)
                    .build(),
            ),
        )
        .await?;

    // Set the color.
    // PlaneSetColor is blocked on CPU engines until https://github.com/KittyCAD/engine/pull/5127 or similar is merged
    if !exec_state.geometry_only() {
        exec_state
            .batch_modeling_cmd(
                ModelingCmdMeta::from_args(exec_state, args),
                ModelingCmd::from(mcmd::PlaneSetColor::builder().color(color).plane_id(plane.id).build()),
            )
            .await?;
    }

    // Though offset planes might be derived from standard planes, they are
    // not standard planes themselves.
    plane.kind = PlaneKind::Custom;
    plane.object_id = Some(plane_object_id);

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::errors::Severity;
    use crate::execution::PlaneInfo;
    use crate::execution::Point3d;
    use crate::execution::parse_execute;

    #[tokio::test(flavor = "multi_thread")]
    async fn plane_of_returns_a_plane_with_a_warning_in_mock_execution() {
        let code = r#"@settings(defaultLengthUnit = mm, kclVersion = 3.0)
profile = sketch(on = XY) {
  rim = circle(center = [0mm, 0mm], start = [12mm, 0mm])
}
disk = region(point = [0mm, 0mm], sketch = profile)
post = extrude(disk, length = 20mm, tagEnd = $postTop)
topPlane = planeOf(post, face = postTop)"#;
        let result = parse_execute(code).await.unwrap();

        assert!(matches!(result.variable("topPlane"), KclValue::Plane { .. }));
        let [issue] = result.issues() else {
            panic!("Expected one warning, got {:?}", result.issues());
        };
        assert_eq!(issue.severity, Severity::Warning);
        let range = issue.source_range;
        assert_eq!(&code[range.start()..range.end()], "planeOf(post, face = postTop)");
    }

    #[test]
    fn fixes_left_handed_plane() {
        let plane_info = PlaneInfo {
            origin: Point3d {
                x: 0.0,
                y: 0.0,
                z: 0.0,
                units: Some(UnitLength::Millimeters),
            },
            x_axis: Point3d {
                x: 1.0,
                y: 0.0,
                z: 0.0,
                units: None,
            },
            y_axis: Point3d {
                x: 0.0,
                y: 1.0,
                z: 0.0,
                units: None,
            },
            z_axis: Point3d {
                x: 0.0,
                y: 0.0,
                z: -1.0,
                units: None,
            },
        };

        // This plane is NOT right-handed.
        assert!(plane_info.is_left_handed());
        // But we can make it right-handed:
        let fixed = plane_info.make_right_handed();
        assert!(fixed.is_right_handed());
    }

    /// Runs `offsetPlane(<plane>, offset = <offset>)` and returns the new
    /// plane's origin in mm.
    async fn offset_plane_origin(plane: &str, offset: &str) -> [f64; 3] {
        let code = format!("@settings(kclVersion = 2.0)\nq = offsetPlane({plane}, offset = {offset})");
        let result = crate::execution::parse_execute(&code).await.unwrap();
        let KclValue::Plane { value: plane } = result.variable("q") else {
            panic!("expected `q` to be a plane");
        };
        let origin = plane.info.origin;
        let units = origin.units.unwrap_or(UnitLength::Millimeters);
        [origin.x, origin.y, origin.z]
            .map(|n| crate::execution::types::adjust_length(units, n, UnitLength::Millimeters).0)
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn offset_plane_moves_by_the_offset_when_axes_are_not_perpendicular() {
        // xAxis and yAxis are unit vectors after coercion, but their cross
        // product is only unit length when they are perpendicular.
        let cases = [
            // 45 degrees apart.
            (
                "{ origin = [0, 0, 0], xAxis = [1, 0, 0], yAxis = [1, 1, 0] }",
                [0.0, 0.0, 10.0],
            ),
            // 30 degrees apart.
            (
                "{ origin = [0, 0, 0], xAxis = [1, 0, 0], yAxis = [cos(30deg), sin(30deg), 0] }",
                [0.0, 0.0, 10.0],
            ),
            // 135 degrees apart, with a non-zero origin.
            (
                "{ origin = [1, 2, 3], xAxis = [1, 0, 0], yAxis = [-1, 1, 0] }",
                [1.0, 2.0, 13.0],
            ),
        ];
        for (plane, expected) in cases {
            let actual = offset_plane_origin(plane, "10").await;
            for (a, e) in actual.iter().zip(expected) {
                assert!((a - e).abs() < 1e-9, "{plane}: expected {expected:?}, got {actual:?}");
            }
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn offset_plane_with_perpendicular_axes_is_unchanged() {
        let cases = [
            ("XY", "10", [0.0, 0.0, 10.0]),
            ("-XY", "10", [0.0, 0.0, -10.0]),
            ("XZ", "10", [0.0, -10.0, 0.0]),
            ("YZ", "1in", [25.4, 0.0, 0.0]),
            (
                "{ origin = [0, 0, 0], xAxis = [1, 0, 0], yAxis = [0, 1, 0] }",
                "10",
                [0.0, 0.0, 10.0],
            ),
            // Non-unit axes are normalized first.
            (
                "{ origin = [0, 0, 0], xAxis = [2, 0, 0], yAxis = [0, 3, 0] }",
                "10",
                [0.0, 0.0, 10.0],
            ),
            (
                "{ origin = [5, 0, 0], xAxis = [0, 0, 4], yAxis = [0, 2, 0] }",
                "-10",
                [15.0, 0.0, 0.0],
            ),
        ];
        for (plane, offset, expected) in cases {
            assert_eq!(
                offset_plane_origin(plane, offset).await,
                expected,
                "offsetPlane({plane}, offset = {offset})"
            );
        }
    }
}
