//! Standard library appearance.

use std::collections::HashSet;

use anyhow::Result;
use kcmc::ModelingCmd;
use kcmc::each_cmd as mcmd;
use kittycad_modeling_cmds::length_unit::LengthUnit;
use kittycad_modeling_cmds::ok_response::OkModelingCmdResponse;
use kittycad_modeling_cmds::output as mout;
use kittycad_modeling_cmds::shared::BodyType;
use kittycad_modeling_cmds::shared::FractionOfEdge;
use kittycad_modeling_cmds::shared::PlanarSurfaceTarget;
use kittycad_modeling_cmds::shared::SurfaceEdgeReference;
use kittycad_modeling_cmds::websocket::OkWebSocketResponseData;
use kittycad_modeling_cmds::{self as kcmc};

use crate::errors::KclError;
use crate::errors::KclErrorDetails;
use crate::execution::BoundedEdge;
use crate::execution::ConsumedSolidOperation;
use crate::execution::ExecState;
use crate::execution::KclValue;
use crate::execution::ModelingCmdMeta;
use crate::execution::Solid;
use crate::execution::SolidCreator;
use crate::execution::types::ArrayLen;
use crate::execution::types::PrimitiveType;
use crate::execution::types::RuntimeType;
use crate::std::Args;
use crate::std::DEFAULT_TOLERANCE_MM;
use crate::std::args::TyF64;
use crate::std::args::coerce_geometry_array;
use crate::std::edge;
use crate::std::extrude::after_surface_creation;
use crate::std::sketch::FaceTag;
use crate::std::solid_consumption::record_consumed_solids;

/// Flips the orientation of a surface, swapping which side is the front and which is the reverse.
pub async fn flip_surface(exec_state: &mut ExecState, args: Args) -> Result<KclValue, KclError> {
    let surface = args.get_unlabeled_kw_arg("surface", &RuntimeType::solids(), exec_state)?;
    let out = inner_flip_surface(surface, exec_state, args).await?;
    Ok(out.into())
}

async fn inner_flip_surface(
    surfaces: Vec<Solid>,
    exec_state: &mut ExecState,
    args: Args,
) -> Result<Vec<Solid>, KclError> {
    for surface in &surfaces {
        exec_state
            .batch_modeling_cmd(
                ModelingCmdMeta::from_args(exec_state, &args),
                ModelingCmd::from(mcmd::Solid3dFlip::builder().object_id(surface.id).build()),
            )
            .await?;
    }

    Ok(surfaces)
}

/// Check if this object is a solid or not.
pub async fn is_solid(exec_state: &mut ExecState, args: Args) -> Result<KclValue, KclError> {
    let argument = args.get_unlabeled_kw_arg("body", &RuntimeType::solid(), exec_state)?;
    let meta = vec![crate::execution::Metadata {
        source_range: args.source_range,
    }];

    let res = inner_is_equal_body_type(argument, exec_state, args, BodyType::Solid).await?;
    Ok(KclValue::Bool { value: res, meta })
}

/// Check if this object is a surface or not.
pub async fn is_surface(exec_state: &mut ExecState, args: Args) -> Result<KclValue, KclError> {
    let argument = args.get_unlabeled_kw_arg("body", &RuntimeType::solid(), exec_state)?;
    let meta = vec![crate::execution::Metadata {
        source_range: args.source_range,
    }];

    let res = inner_is_equal_body_type(argument, exec_state, args, BodyType::Surface).await?;
    Ok(KclValue::Bool { value: res, meta })
}

async fn inner_is_equal_body_type(
    surface: Solid,
    exec_state: &mut ExecState,
    args: Args,
    expected: BodyType,
) -> Result<bool, KclError> {
    if args.ctx.no_engine_commands().await {
        // In mock execution, we can't query the surface type and know it for real.
        // So just give a best-effort attempt to figure out the surface/solid type.
        return if let Some(body_type) = surface.best_guess_body_type {
            Ok(expected == body_type)
        } else {
            // No body type known, so we don't know whether this is true or false.
            // Best effort guess is false.
            // Hopefully shouldn't matter to mock execution.
            Ok(false)
        };
    }

    Ok(expected == query_body_type(&surface, exec_state, &args).await?)
}

pub(crate) async fn query_body_type(
    surface: &Solid,
    exec_state: &mut ExecState,
    args: &Args,
) -> Result<BodyType, KclError> {
    let meta = ModelingCmdMeta::from_args(exec_state, args);
    let cmd = ModelingCmd::from(mcmd::Solid3dGetBodyType::builder().object_id(surface.id).build());

    let response = exec_state.send_modeling_cmd(meta, cmd).await?;

    let OkWebSocketResponseData::Modeling {
        modeling_response: OkModelingCmdResponse::Solid3dGetBodyType(body),
    } = response
    else {
        return Err(KclError::new_semantic(KclErrorDetails::new(
            format!(
                "Engine returned invalid response, it should have returned Solid3dGetBodyType but it returned {response:#?}"
            ),
            vec![args.source_range],
        )));
    };

    Ok(body.body_type)
}

pub async fn delete_face(exec_state: &mut ExecState, args: Args) -> Result<KclValue, KclError> {
    let body = args.get_unlabeled_kw_arg("body", &RuntimeType::solid(), exec_state)?;
    let faces: Option<Vec<FaceTag>> = args.get_kw_arg_opt(
        "faces",
        &RuntimeType::Array(Box::new(RuntimeType::tagged_face()), ArrayLen::Minimum(1)),
        exec_state,
    )?;
    let face_indices: Option<Vec<TyF64>> = args.get_kw_arg_opt(
        "faceIndices",
        &RuntimeType::Array(Box::new(RuntimeType::count()), ArrayLen::Minimum(1)),
        exec_state,
    )?;
    let face_indices = if let Some(face_indices) = face_indices {
        let faces = face_indices
            .into_iter()
            .map(|num| {
                crate::try_f64_to_u32(num.n).ok_or_else(|| {
                    KclError::new_semantic(KclErrorDetails::new(
                        format!("Face indices must be whole numbers, got {}", num.n),
                        vec![args.source_range],
                    ))
                })
            })
            .collect::<Result<Vec<_>, _>>()?;
        Some(faces)
    } else {
        None
    };
    inner_delete_face(body, faces, face_indices, exec_state, args)
        .await
        .map(Box::new)
        .map(|value| KclValue::Solid { value })
}

async fn inner_delete_face(
    mut body: Solid,
    tagged_faces: Option<Vec<FaceTag>>,
    face_indices: Option<Vec<u32>>,
    exec_state: &mut ExecState,
    args: Args,
) -> Result<Solid, KclError> {
    // Validate args:
    // User has to give us SOMETHING to delete.
    if tagged_faces.is_none() && face_indices.is_none() {
        return Err(KclError::new_semantic(KclErrorDetails::new(
            "You must use either the `faces` or the `faceIndices` parameter".to_string(),
            vec![args.source_range],
        )));
    }

    // Early return for mock response, just return the same solid.
    // If we tracked faces, we would remove some faces... but we don't really.
    let no_engine_commands = args.ctx.no_engine_commands().await;
    if no_engine_commands {
        return Ok(body);
    }

    // Chamfers and fillets are batched until the end of the file so they do not
    // invalidate source edge IDs too early. If deleteFace targets one of those
    // generated faces, the edge cut must be flushed before the delete command
    // references it.
    exec_state
        .flush_batch_for_solids(
            ModelingCmdMeta::from_args(exec_state, &args),
            std::slice::from_ref(&body),
        )
        .await?;

    // Combine the list of faces, both tagged and indexed.
    let tagged_faces = tagged_faces.unwrap_or_default();
    let face_indices = face_indices.unwrap_or_default();
    // Get the face's ID
    let mut face_ids = HashSet::with_capacity(face_indices.len() + tagged_faces.len());

    for tagged_face in tagged_faces {
        let face_id = tagged_face.get_face_id(&body, exec_state, &args, false).await?;
        face_ids.insert(face_id);
    }

    for face_index in face_indices {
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
        face_ids.insert(inner_resp.face_id);
    }

    // Now that we've got all the faces, delete them all.
    let delete_face_response = exec_state
        .send_modeling_cmd(
            ModelingCmdMeta::from_args(exec_state, &args),
            ModelingCmd::from(
                mcmd::EntityDeleteChildren::builder()
                    .entity_id(body.id)
                    .child_entity_ids(face_ids)
                    .build(),
            ),
        )
        .await?;

    let OkWebSocketResponseData::Modeling {
        modeling_response: OkModelingCmdResponse::EntityDeleteChildren(mout::EntityDeleteChildren { .. }),
    } = delete_face_response
    else {
        return Err(KclError::new_semantic(KclErrorDetails::new(
            format!(
                "Engine returned invalid response, it should have returned EntityDeleteChildren but it returned {delete_face_response:?}"
            ),
            vec![args.source_range],
        )));
    };

    // Return the same body, it just has fewer faces.
    // And it's _probably_ a polysurface now, because if it was a solid before,
    // it's _probably_ a surface after some required face was deleted and the volume
    // is no longer closed. If it was a surface before, it's still a surface.
    body.best_guess_body_type = Some(BodyType::Surface);
    Ok(body)
}

/// Create a new surface that blends between two edges of separate surface bodies
pub async fn blend(exec_state: &mut ExecState, args: Args) -> Result<KclValue, KclError> {
    // A value piped into `blend()` skips signature coercion. Check its outer
    // length here so both call forms reject `[[edge1, edge2]]`.
    let edges = args.get_unlabeled_kw_arg(
        "edges",
        &RuntimeType::Array(Box::new(RuntimeType::any()), ArrayLen::Known(2)),
        exec_state,
    )?;
    let edges = coerce_geometry_array(
        edges,
        RuntimeType::Array(
            Box::new(RuntimeType::Union(vec![
                RuntimeType::Primitive(PrimitiveType::BoundedEdge),
                RuntimeType::tagged_edge(),
                edge::edge_specifier_type(),
            ])),
            ArrayLen::Known(2),
        ),
        args.unlabeled_kw_arg_unconverted()
            .map_or(args.source_range, |arg| arg.source_range),
        exec_state,
    )?;
    let mut bounded_edges = Vec::with_capacity(edges.len());
    for edge in edges {
        bounded_edges.push(resolve_blend_edge(edge, exec_state, &args).await?);
    }

    inner_blend(bounded_edges, exec_state, args.clone())
        .await
        .map(Box::new)
        .map(|value| KclValue::Solid { value })
}

/// When edge specifiers are used, the first face in `sideFaces` is used in the
/// [`BoundedEdge`] struct.
async fn resolve_blend_edge(edge: KclValue, exec_state: &mut ExecState, args: &Args) -> Result<BoundedEdge, KclError> {
    match edge {
        KclValue::BoundedEdge { value, .. } => Ok(value),
        KclValue::TagIdentifier(tag) => {
            let tagged_edge = args.get_tag_engine_info(exec_state, &tag)?;
            Ok(BoundedEdge {
                face_id: tagged_edge.geometry.id(),
                edge_id: Some(tagged_edge.id),
                edge_specifier: None,
                lower_bound: 0.0,
                upper_bound: 1.0,
            })
        }
        KclValue::Object { value: obj, .. } => {
            let spec = edge::parse_edge_specifier_object(&obj, args)?;
            let face_id = edge::face_id_from_first_side_face(&spec, exec_state, args)?;
            Ok(BoundedEdge {
                face_id,
                edge_id: None,
                edge_specifier: Some(spec),
                lower_bound: 0.0,
                upper_bound: 1.0,
            })
        }
        _ => Err(KclError::new_internal(KclErrorDetails::new(
            "Unexpected edge value while preparing blend edges. Expected BoundedEdge, tagged edge, or edge specifier object (e.g. { sideFaces = [...], endFaces = [...], index = 0 }).".to_owned(),
            vec![args.source_range],
        ))),
    }
}

async fn inner_blend(edges: Vec<BoundedEdge>, exec_state: &mut ExecState, args: Args) -> Result<Solid, KclError> {
    let id = exec_state.next_uuid();

    let mut surface_refs = Vec::with_capacity(edges.len());
    for edge in &edges {
        let fraction = if let Some(eid) = edge.edge_id {
            FractionOfEdge::builder()
                .edge_id(eid)
                .lower_bound(edge.lower_bound)
                .upper_bound(edge.upper_bound)
                .build()
        } else if let Some(ref spec) = edge.edge_specifier {
            let resolved = edge::resolve_unresolved_edge_specifier(edge.face_id, spec, exec_state, &args).await?;
            FractionOfEdge::builder()
                .edge_specifier(resolved)
                .lower_bound(edge.lower_bound)
                .upper_bound(edge.upper_bound)
                .build()
        } else {
            return Err(KclError::new_internal(KclErrorDetails::new(
                "BoundedEdge must have edge_id or edge_specifier".to_owned(),
                vec![args.source_range],
            )));
        };
        surface_refs.push(
            SurfaceEdgeReference::builder()
                .object_id(edge.face_id)
                .edges(vec![fraction])
                .build(),
        );
    }

    exec_state
        .batch_modeling_cmd(
            ModelingCmdMeta::from_args_id(exec_state, &args, id),
            ModelingCmd::from(mcmd::SurfaceBlend::builder().surfaces(surface_refs).build()),
        )
        .await?;

    let solid = Solid {
        id,
        value_id: id,
        topology_id: id,
        tag_update_source_artifact_id: None,
        pattern_source_artifact_id: None,
        best_guess_body_type: Some(BodyType::Surface),
        artifact_id: id.into(),
        value: vec![],
        faces: Default::default(),
        creator: SolidCreator::Procedural,
        start_cap_id: None,
        end_cap_id: None,
        edge_cuts: vec![],
        pending_edge_cut_ids: vec![],
        units: exec_state.length_unit(),
        sectional: false,
        meta: vec![crate::execution::Metadata {
            source_range: args.source_range,
        }],
    };
    //TODO: How do we pass back the two new edge ids that were created?
    Ok(solid)
}

/// Stitch multiple surfaces together into one polysurface
pub async fn join(exec_state: &mut ExecState, args: Args) -> Result<KclValue, KclError> {
    let selection: Vec<Solid> = args.get_unlabeled_kw_arg("selection", &RuntimeType::solids(), exec_state)?;
    let tolerance: Option<TyF64> = args.get_kw_arg_opt("tolerance", &RuntimeType::length(), exec_state)?;

    inner_join(selection, tolerance, exec_state, args)
        .await
        .map(Box::new)
        .map(|value| KclValue::Solid { value })
}

async fn inner_join(
    selection: Vec<Solid>,
    tolerance: Option<TyF64>,
    exec_state: &mut ExecState,
    args: Args,
) -> Result<Solid, KclError> {
    if selection.len() == 1 {
        let cmd = mcmd::Solid3dJoin::builder().object_id(selection[0].id).build();

        exec_state
            .batch_modeling_cmd(ModelingCmdMeta::from_args(exec_state, &args), ModelingCmd::from(cmd))
            .await?;

        Ok(selection[0].clone())
    } else {
        let body_out_id = exec_state.next_uuid();

        exec_state
            .flush_batch_for_solids(ModelingCmdMeta::from_args(exec_state, &args), &selection)
            .await?;

        let body_ids = selection.iter().map(|body| body.id).collect();
        let tolerance = tolerance
            .as_ref()
            .map(|t| t.unwrap_to_mm())
            .unwrap_or(DEFAULT_TOLERANCE_MM);
        let cmd = mcmd::Solid3dMultiJoin::builder()
            .object_ids(body_ids)
            .tolerance(LengthUnit(tolerance))
            .build();

        exec_state
            .batch_modeling_cmd(
                ModelingCmdMeta::from_args_id(exec_state, &args, body_out_id),
                ModelingCmd::from(cmd),
            )
            .await?;

        let solid = Solid {
            id: body_out_id,
            value_id: body_out_id,
            topology_id: body_out_id,
            tag_update_source_artifact_id: None,
            pattern_source_artifact_id: None,
            best_guess_body_type: None,
            artifact_id: body_out_id.into(),
            value: vec![],
            faces: Default::default(),
            creator: SolidCreator::Procedural,
            start_cap_id: None,
            end_cap_id: None,
            edge_cuts: vec![],
            pending_edge_cut_ids: vec![],
            units: exec_state.length_unit(),
            sectional: false,
            meta: vec![args.source_range.into()],
        };
        record_consumed_solids(
            exec_state,
            &selection,
            ConsumedSolidOperation::JoinSurfaces,
            std::slice::from_ref(&solid),
        );
        Ok(solid)
    }
}

/// Fill regions or a closed boundary of swept-body edges with planar surfaces.
pub async fn planar_surface(exec_state: &mut ExecState, args: Args) -> Result<KclValue, KclError> {
    let curves: Vec<KclValue> = args.get_unlabeled_kw_arg(
        "curves",
        &RuntimeType::Union(vec![
            RuntimeType::sketch(),
            RuntimeType::Array(Box::new(RuntimeType::any()), ArrayLen::Minimum(1)),
        ]),
        exec_state,
    )?;
    let tolerance: Option<TyF64> = args.get_kw_arg_opt("tolerance", &RuntimeType::length(), exec_state)?;
    let targets = if matches!(curves.first(), Some(KclValue::Sketch { .. })) {
        curves
            .iter()
            .map(|curve| match curve {
                KclValue::Sketch { value } if value.origin_sketch_id.is_some() => {
                    Ok(PlanarSurfaceTarget::Region { region_id: value.id })
                }
                _ => Err(KclError::new_semantic(KclErrorDetails::new(
                    "Pass only regions created with `region(...)`, or a list of Face API edge selectors to `planarSurface`."
                        .to_owned(),
                    vec![args.source_range],
                ))),
            })
            .collect::<Result<Vec<_>, KclError>>()?
    } else {
        vec![PlanarSurfaceTarget::Edge {
            specifier: edge::parse_edge_refs_to_references(curves, None, exec_state, &args).await?,
        }]
    };
    let tolerance = LengthUnit(
        tolerance
            .as_ref()
            .map(|t| t.unwrap_to_mm())
            .unwrap_or(DEFAULT_TOLERANCE_MM),
    );

    let mut surface_ids = Vec::with_capacity(targets.len());
    for target in targets {
        let surface_id = exec_state.next_uuid();
        exec_state
            .batch_modeling_cmd(
                ModelingCmdMeta::from_args_id(exec_state, &args, surface_id),
                ModelingCmd::from(
                    mcmd::CreatePlanarSurface::builder()
                        .target(target)
                        .tolerance(tolerance)
                        .build(),
                ),
            )
            .await?;
        surface_ids.push(surface_id);
    }

    let mut surfaces = Vec::with_capacity(surface_ids.len());
    for surface_id in surface_ids {
        surfaces.push(after_surface_creation(surface_id.into(), None, exec_state, &args).await?);
    }
    Ok(surfaces.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::execution::MockConfig;
    use crate::execution::parse_execute;

    #[tokio::test(flavor = "multi_thread")]
    async fn blend_flattens_nested_edges() {
        const TEMPLATE: &str = r#"
@settings(kclVersion = 3.0)

profiles = sketch(on = XY) {
  circleA = circle(center = [var 0mm, var 0mm], start = [var 2mm, var 0mm])
  circleB = circle(center = [var 8mm, var 0mm], start = [var 10mm, var 0mm])
}
sectionA = region(segments = [profiles.circleA])
sectionB = region(segments = [profiles.circleB])
surfaceA = extrude(sectionA, length = 3mm, bodyType = SURFACE)
surfaceB = extrude(sectionB, length = 3mm, bodyType = SURFACE)

edgeA = { sideFaces = [sectionA.tags.circleA], index = 0 }
edgeB = { sideFaces = [sectionB.tags.circleB], index = 0 }
__BLEND_CALL__
"#;
        let flat = TEMPLATE.replace("__BLEND_CALL__", "blend([edgeA, edgeB])");
        let nested = TEMPLATE.replace("__BLEND_CALL__", "blend([[edgeA, edgeB], []])");
        let flat_result = parse_execute(&flat).await.unwrap();
        let nested_result = parse_execute(&nested).await.unwrap();
        let blend_command = |result: &crate::execution::ExecTestResults| {
            result.root_module_artifact_commands().iter().find_map(|cmd| {
                if let super::ModelingCmd::SurfaceBlend(blend) = &cmd.command {
                    Some(blend.clone())
                } else {
                    None
                }
            })
        };

        assert_eq!(
            blend_command(&nested_result).unwrap(),
            blend_command(&flat_result).unwrap()
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn blend_checks_edge_count_after_flattening() {
        let edge = "{ sideFaces = [] }";
        for edges in [
            "[[], []]".to_owned(),
            format!("[[], [{edge}]]"),
            format!("[[], [{edge}, {edge}, {edge}]]"),
        ] {
            let err = parse_execute(&format!("blend({edges})")).await.unwrap_err();
            assert!(matches!(err, KclError::Semantic { .. }), "{err:?}");
            assert!(err.message().contains("an array of 2"), "{err:?}");
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn blend_rejects_a_single_outer_group() {
        for call in ["blend([[1, 2]])", "[[1, 2]] |> blend()"] {
            let err = parse_execute(call).await.unwrap_err();
            assert!(err.message().contains("an array of 2"), "{err:?}");
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn planar_surface_batches_regions_in_input_order() {
        let result = parse_execute(
            r#"
@settings(kclVersion = 3.0, experimentalFeatures = allow)
profile = sketch(on = XY) {
  left = circle(start = [2mm, 0mm], center = [0mm, 0mm])
  right = circle(start = [12mm, 0mm], center = [10mm, 0mm])
}
leftRegion = region(segments = [profile.left])
rightRegion = region(segments = [profile.right])
surfaces = planarSurface([leftRegion, rightRegion], tolerance = 0.01mm)
"#,
        )
        .await
        .unwrap();
        let region_ids = ["leftRegion", "rightRegion"].map(|name| {
            let KclValue::Sketch { value } = result.variable(name) else {
                panic!("expected a region");
            };
            value.id
        });
        let commands = result
            .root_module_artifact_commands()
            .iter()
            .enumerate()
            .filter_map(|(index, command)| match &command.command {
                ModelingCmd::CreatePlanarSurface(params) => Some((index, command.cmd_id, params)),
                _ => None,
            })
            .collect::<Vec<_>>();
        let surfaces = result.variable("surfaces").into_array();
        assert_eq!(commands.len(), 2);
        assert_eq!(surfaces.len(), 2);
        assert_eq!(commands[1].0, commands[0].0 + 1);
        assert_ne!(commands[0].1, commands[1].1);
        for (index, surface) in surfaces.iter().enumerate() {
            assert_eq!(commands[index].2.tolerance, LengthUnit(0.01));
            assert_eq!(
                commands[index].2.target,
                PlanarSurfaceTarget::Region {
                    region_id: region_ids[index]
                }
            );
            let KclValue::Solid { value } = surface else {
                panic!("expected a surface body");
            };
            assert_eq!(value.id, commands[index].1);
            assert_eq!(value.artifact_id, commands[index].1.into());
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn planar_surface_preserves_face_api_disambiguation() {
        let result = parse_execute(
            r#"
@settings(kclVersion = 3.0, experimentalFeatures = allow)
profile = sketch(on = XY) {
  circle1 = circle(start = [2mm, 0mm], center = [0mm, 0mm])
}
selected = region(segments = [profile.circle1])
body = extrude(selected, length = 5mm, tagEnd = $end)
surface = planarSurface([{
  sideFaces = [body.sketch.tags.circle1],
  endFaces = [body.faces.end],
  index = 0
}], tolerance = 0.01mm)
"#,
        )
        .await
        .unwrap();
        let command = result
            .root_module_artifact_commands()
            .iter()
            .find_map(|command| match &command.command {
                ModelingCmd::CreatePlanarSurface(params) => Some((command.cmd_id, params)),
                _ => None,
            })
            .unwrap();
        let (command_id, params) = command;
        let PlanarSurfaceTarget::Edge { specifier } = &params.target else {
            panic!("expected Face API edge selectors");
        };
        assert_eq!(specifier.len(), 1);
        assert_eq!(specifier[0].side_faces.len(), 1);
        assert_eq!(specifier[0].end_faces.len(), 1);
        assert_eq!(specifier[0].index, Some(0));
        assert_eq!(params.tolerance, LengthUnit(0.01));
        let surfaces = result.variable("surface").into_array();
        let [KclValue::Solid { value }] = surfaces.as_slice() else {
            panic!("expected one surface body");
        };
        assert_eq!(value.id, command_id);
        assert_eq!(value.artifact_id, command_id.into());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn planar_surface_rejects_sketches_and_mixed_inputs() {
        for input in [
            "profile",
            "[profile.circle1]",
            "[]",
            "[selected, { sideFaces = [body.sketch.tags.circle1] }]",
            "[{ sideFaces = [body.sketch.tags.circle1] }, selected]",
        ] {
            let error = parse_execute(&format!(
                r#"
@settings(kclVersion = 3.0, experimentalFeatures = allow)
profile = sketch(on = XY) {{
  circle1 = circle(start = [2mm, 0mm], center = [0mm, 0mm])
}}
selected = region(segments = [profile.circle1])
body = extrude(selected, length = 5mm)
surface = planarSurface({input})
"#,
            ))
            .await
            .unwrap_err();
            assert!(
                error.message().contains("region")
                    || error.message().contains("sideFaces")
                    || error.message().contains("empty array"),
                "{error:?}"
            );
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn mock_body_type_queries_use_locally_known_type() {
        let code = r#"
@settings(defaultLengthUnit = mm, kclVersion = 2.0)

solidSketch = sketch(on = XY) {
  profile = circle(
    start = [var 5mm, var 0mm],
    center = [var 0mm, var 0mm],
  )
}
solid = extrude(
  region(segments = [solidSketch.profile]),
  length = 5mm,
  bodyType = "solid",
)

surfaceSketch = sketch(on = XY) {
  profile = circle(
    start = [var 20mm, var 0mm],
    center = [var 15mm, var 0mm],
  )
}
surface = extrude(
  region(segments = [surfaceSketch.profile]),
  length = 5mm,
  bodyType = "surface",
)

assertIs(isSolid(solid))
assertIs(!isSurface(solid))
assertIs(isSurface(surface))
assertIs(!isSolid(surface))
"#;

        let program = crate::Program::parse_no_errs(code).unwrap();
        let ctx = crate::ExecutorContext::new_mock(None).await;
        let result = ctx.run_mock(&program, &MockConfig::default()).await;
        ctx.close().await;
        result.unwrap();
    }
}
