//! Functions for handling and converting IDs.

use anyhow::Result;
use kcmc::ModelingCmd;
use kcmc::each_cmd as mcmd;
use kittycad_modeling_cmds::ok_response::OkModelingCmdResponse;
use kittycad_modeling_cmds::shared::Point3d;
use kittycad_modeling_cmds::websocket::OkWebSocketResponseData;
use kittycad_modeling_cmds::{self as kcmc};

use crate::errors::KclError;
use crate::errors::KclErrorDetails;
use crate::exec::KclValue;
use crate::execution::EdgeRefactorStdlibFn;
use crate::execution::ExecState;
use crate::execution::ExtrudeSurface;
use crate::execution::GeoMeta;
use crate::execution::Geometry;
use crate::execution::Metadata;
use crate::execution::ModelingCmdMeta;
use crate::execution::Solid;
use crate::execution::TagEngineInfo;
use crate::execution::TagIdentifier;
use crate::execution::types::RuntimeType;
use crate::parsing::ast::types::TagDeclarator;
use crate::std::Args;
use crate::std::args::TyF64;
use crate::std::edge;

fn checked_index(value: TyF64, args: &Args) -> Result<u32, KclError> {
    crate::try_f64_to_u32(value.n).ok_or_else(|| {
        KclError::new_argument(KclErrorDetails::new(
            format!("The `index` must be a whole number from 0 to {}.", u32::MAX),
            vec![
                args.labeled
                    .get("index")
                    .map_or(args.source_range, |arg| arg.source_range),
            ],
        ))
    })
}

/// Translates face indices to face IDs.
pub async fn face_id(exec_state: &mut ExecState, args: Args) -> Result<KclValue, KclError> {
    let body = args.get_unlabeled_kw_arg("body", &RuntimeType::solid(), exec_state)?;
    let face_index = checked_index(args.get_kw_arg("index", &RuntimeType::count(), exec_state)?, &args)?;

    inner_face_id(body, face_index, exec_state, args).await
}

/// Translates face indices to face IDs.
async fn inner_face_id(
    body: Solid,
    face_index: u32,
    exec_state: &mut ExecState,
    args: Args,
) -> Result<KclValue, KclError> {
    let no_engine_commands = args.ctx.no_engine_commands().await;
    // Handle mock execution
    let face_id = if no_engine_commands {
        exec_state.next_uuid()
    } else {
        // Query engine, unpack response.
        let face_uuid_response = exec_state
            .send_modeling_cmd(
                ModelingCmdMeta::from_args(exec_state, &args),
                ModelingCmd::from(
                    mcmd::Solid3dGetFaceUuid::builder()
                        .object_id(body.id)
                        .face_index(face_index)
                        .build(),
                ),
            )
            .await?;
        let OkWebSocketResponseData::Modeling {
            modeling_response: OkModelingCmdResponse::Solid3dGetFaceUuid(inner_resp),
        } = face_uuid_response
        else {
            return Err(KclError::new_semantic(KclErrorDetails::new(
                format!(
                    "Engine returned invalid response, it should have returned Solid3dGetFaceUuid but it returned {face_uuid_response:?}"
                ),
                vec![args.source_range],
            )));
        };
        inner_resp.face_id
    };

    let new_tag_name = format!("face_id_{}", face_id.to_string().replace('-', "_"));
    let new_tag_node = TagDeclarator::new(&new_tag_name);

    let mut tagged_surface = body
        .value
        .iter()
        .find(|surface| surface.face_id() == face_id)
        .cloned()
        .unwrap_or_else(|| {
            // Booleans and imported solids can have engine face IDs that we don't track in
            // `body.value`, but `faceId` should still return a usable tagged face.
            ExtrudeSurface::ExtrudePlane(crate::execution::ExtrudePlane {
                face_id,
                tag: None,
                geo_meta: GeoMeta {
                    id: face_id,
                    metadata: args.source_range.into(),
                },
            })
        });
    tagged_surface.set_surface_tag(&new_tag_node);

    let new_tag = TagIdentifier {
        value: new_tag_name,
        info: vec![(
            exec_state.stack().current_epoch(),
            TagEngineInfo {
                id: tagged_surface.get_id(),
                geometry: Geometry::Solid(body),
                path: None,
                surface: Some(tagged_surface),
            },
        )],
        meta: vec![Metadata {
            source_range: args.source_range,
        }],
    };

    Ok(KclValue::TagIdentifier(Box::new(new_tag)))
}

/// Translates edge indices to edge IDs.
pub async fn edge_id(exec_state: &mut ExecState, args: Args) -> Result<KclValue, KclError> {
    let body = args.get_unlabeled_kw_arg("body", &RuntimeType::solid(), exec_state)?;
    let edge_index = args
        .get_kw_arg_opt("index", &RuntimeType::count(), exec_state)?
        .map(|n| checked_index(n, &args))
        .transpose()?;
    let closest_to: Option<[TyF64; 3]> = args.get_kw_arg_opt("closestTo", &RuntimeType::point3d(), exec_state)?;
    let closest_to = closest_to
        .map(|point| {
            [
                point[0].unwrap_to_mm(),
                point[1].unwrap_to_mm(),
                point[2].unwrap_to_mm(),
            ]
        })
        .map(|[x, y, z]| Point3d { x, y, z });
    match (edge_index, closest_to) {
        (None, None) => Err(KclError::new_semantic(KclErrorDetails::new(
            "Must use either `index` or `closestTo`".to_string(),
            vec![args.source_range],
        ))),
        (None, Some(closest_to)) => inner_edge_id_by_point(body, closest_to, exec_state, args).await,
        (Some(edge_index), None) => inner_edge_id(body, edge_index, exec_state, args).await,
        (Some(_), Some(_)) => Err(KclError::new_semantic(KclErrorDetails::new(
            "Cannot use both `index` and `closestTo`".to_string(),
            vec![args.source_range],
        ))),
    }
}

/// Translates edge indices to edge IDs.
async fn inner_edge_id(
    body: Solid,
    edge_index: u32,
    exec_state: &mut ExecState,
    args: Args,
) -> Result<KclValue, KclError> {
    // Handle mock execution
    let no_engine_commands = args.ctx.no_engine_commands().await;
    let edge_id = if no_engine_commands {
        exec_state.next_uuid()
    } else {
        let edge_uuid_response = exec_state
            .send_modeling_cmd(
                ModelingCmdMeta::from_args(exec_state, &args),
                ModelingCmd::from(
                    mcmd::Solid3dGetEdgeUuid::builder()
                        .object_id(body.id)
                        .edge_index(edge_index)
                        .build(),
                ),
            )
            .await?;

        let OkWebSocketResponseData::Modeling {
            modeling_response: OkModelingCmdResponse::Solid3dGetEdgeUuid(inner_resp),
        } = edge_uuid_response
        else {
            return Err(KclError::new_semantic(KclErrorDetails::new(
                format!(
                    "Engine returned invalid response, it should have returned Solid3dGetEdgeUuid but it returned {edge_uuid_response:?}"
                ),
                vec![args.source_range],
            )));
        };
        let edge_id = inner_resp.edge_id;

        if let Ok(meta) = edge::get_refactor_meta_for_edge(
            exec_state,
            edge_id,
            &args,
            args.source_range,
            EdgeRefactorStdlibFn::EdgeId,
        )
        .await
        {
            exec_state.record_edge_refactor_meta(meta);
        }

        edge_id
    };
    Ok(KclValue::Uuid {
        value: edge_id,
        meta: vec![Metadata {
            source_range: args.source_range,
        }],
    })
}

/// Finds ID of edge closest to this point.
async fn inner_edge_id_by_point(
    body: Solid,
    closest_point: Point3d<f64>,
    exec_state: &mut ExecState,
    args: Args,
) -> Result<KclValue, KclError> {
    // Handle mock execution
    let no_engine_commands = args.ctx.no_engine_commands().await;
    let edge_id = if no_engine_commands {
        exec_state.next_uuid()
    } else {
        let edge_uuid_response = exec_state
            .send_modeling_cmd(
                ModelingCmdMeta::from_args(exec_state, &args),
                ModelingCmd::from(
                    mcmd::ClosestEdge::builder()
                        .object_id(body.id)
                        .closest_to(closest_point)
                        .build(),
                ),
            )
            .await?;

        let OkWebSocketResponseData::Modeling {
            modeling_response: OkModelingCmdResponse::ClosestEdge(inner_resp),
        } = edge_uuid_response
        else {
            return Err(KclError::new_semantic(KclErrorDetails::new(
                format!(
                    "Engine returned invalid response, it should have returned ClosestEdge but it returned {edge_uuid_response:?}"
                ),
                vec![args.source_range],
            )));
        };
        let Some(edge_id) = inner_resp.edge_id else {
            return Err(KclError::new_semantic(KclErrorDetails::new(
                "Engine didn't find any edges near this point".to_string(),
                vec![args.source_range],
            )));
        };

        if let Ok(meta) = edge::get_refactor_meta_for_edge(
            exec_state,
            edge_id,
            &args,
            args.source_range,
            EdgeRefactorStdlibFn::EdgeId,
        )
        .await
        {
            exec_state.record_edge_refactor_meta(meta);
        }

        edge_id
    };
    Ok(KclValue::Uuid {
        value: edge_id,
        meta: vec![Metadata {
            source_range: args.source_range,
        }],
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const BODY: &str = r#"@settings(kclVersion = "3.0")
profile = sketch(on = XY) {
  c = circle(start = [var 2mm, var 0mm], center = [var 0mm, var 0mm])
}
body = extrude(region(segments = [profile.c]), length = 10mm)
"#;

    #[tokio::test(flavor = "multi_thread")]
    async fn invalid_indices_highlight_the_index_expression() {
        let ctx = crate::ExecutorContext::new_mock(None).await;
        for function in ["faceId", "edgeId"] {
            for index in ["3.5", "-1", "4294967296"] {
                let code = format!("{BODY}result = {function}(body, index = {index})");
                let program = crate::Program::parse_no_errs(&code).unwrap();
                let error = ctx
                    .run_mock(&program, &crate::MockConfig::default())
                    .await
                    .unwrap_err()
                    .error;
                assert!(
                    matches!(error, KclError::Argument { .. }),
                    "{function}({index}): {error:?}"
                );
                assert!(error.message().contains("whole number from 0 to 4294967295"));
                let range = error.source_ranges()[0];
                assert_eq!(&code[range.start()..range.end()], index);
            }
        }
        ctx.close().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn id_lookups_accept_index_bounds_and_closest_point() {
        let code = format!(
            "{BODY}firstFace = faceId(body, index = 0)
lastFace = faceId(body, index = 4294967295)
firstEdge = edgeId(body, index = 0)
lastEdge = edgeId(body, index = 4294967295)
nearest = edgeId(body, closestTo = [2mm, 0mm, 0mm])"
        );
        let program = crate::Program::parse_no_errs(&code).unwrap();
        let ctx = crate::ExecutorContext::new_mock(None).await;
        ctx.run_mock(&program, &crate::MockConfig::default()).await.unwrap();
        ctx.close().await;
    }
}
