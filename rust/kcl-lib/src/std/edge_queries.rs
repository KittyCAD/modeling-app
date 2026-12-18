//! Experimental queries over the edges of a live body.

use kittycad_modeling_cmds::ModelingCmd;
use kittycad_modeling_cmds::each_cmd as mcmd;
use kittycad_modeling_cmds::length_unit::LengthUnit;
use kittycad_modeling_cmds::ok_response::OkModelingCmdResponse;
use kittycad_modeling_cmds::shared::FilteredEdgeSelection;
use kittycad_modeling_cmds::websocket::OkWebSocketResponseData;
use uuid::Uuid;

use super::Args;
use super::args::TyF64;
use crate::SourceRange;
use crate::errors::KclError;
use crate::errors::KclErrorDetails;
use crate::execution::ExecState;
use crate::execution::FaceParentSolid;
use crate::execution::KclValue;
use crate::execution::ModelingCmdMeta;
use crate::execution::Solid;
use crate::execution::types::ArrayLen;
use crate::execution::types::PrimitiveType;
use crate::execution::types::RuntimeType;

pub(super) async fn edges_of(exec: &mut ExecState, args: Args) -> Result<KclValue, KclError> {
    let solid: Option<Box<Solid>> = args
        .unlabeled_kw_arg_unconverted()
        .filter(|arg| !matches!(arg.value, KclValue::KclNone { .. }))
        .map(|_| args.get_unlabeled_kw_arg("solid", &RuntimeType::solid(), exec))
        .transpose()?;
    let face_set = RuntimeType::Array(Box::new(RuntimeType::Primitive(PrimitiveType::Face)), ArrayLen::None);
    let sides = RuntimeType::Array(Box::new(face_set.clone()), ArrayLen::Known(2));
    let ends = RuntimeType::Array(Box::new(face_set.clone()), ArrayLen::None);
    let sides: Option<Vec<KclValue>> = args.get_kw_arg_opt("sideFaces", &sides, exec)?;
    let boundary: Option<KclValue> = args.get_kw_arg_opt("boundaryOf", &face_set, exec)?;
    let ends: Option<Vec<KclValue>> = args.get_kw_arg_opt("endFaces", &ends, exec)?;
    let is_boundary = boundary.is_some();
    let mut boundary_parents: Vec<FaceParentSolid> = Vec::new();
    let (owner, side_faces, end_faces) = match (sides, boundary) {
        (Some(sides), None) => {
            let owner = solid
                .as_ref()
                .ok_or_else(|| query_error(args.source_range, "sideFaces requires a solid."))?
                .id;
            (
                Some(owner),
                face_groups(sides, owner, args.source_range)?,
                face_groups(ends.unwrap_or_default(), owner, args.source_range)?,
            )
        }
        (None, Some(boundary)) if ends.is_none() => {
            let mut owner = solid.as_ref().map(|solid| solid.id);
            let mut ids = Vec::new();
            for face in boundary.into_array() {
                let KclValue::Face { value } = face else {
                    return Err(query_error(args.source_range, "Expected a set of faces."));
                };
                let face_owner = value.parent_solid.solid_id;
                if *owner.get_or_insert(face_owner) != face_owner {
                    return Err(query_error(
                        args.source_range,
                        "Boundary query faces must belong to one body.",
                    ));
                }
                ids.push(value.id);
                boundary_parents.push(value.parent_solid);
            }
            (owner, vec![ids], Vec::new())
        }
        (None, Some(_)) => return Err(query_error(args.source_range, "A boundary query cannot use endFaces.")),
        _ => {
            return Err(query_error(
                args.source_range,
                "Provide either sideFaces or boundaryOf.",
            ));
        }
    };
    let index = optional_count("index", exec, &args)?;
    let expect_candidate_count = optional_count("expectCandidateCount", exec, &args)?;
    let expect_count = optional_count("expectCount", exec, &args)?;

    let selection = spatial_selection(exec, &args, index)?;
    if is_boundary && selection.is_some() {
        return Err(query_error(
            args.source_range,
            "A boundary query supports the body's edge order only.",
        ));
    }
    if selection.is_some() && expect_candidate_count.is_some() {
        return Err(query_error(
            args.source_range,
            "expectCandidateCount applies only to the body's edge order.",
        ));
    }

    let spatial = selection.is_some();
    let loop_filter: Option<String> = args.get_kw_arg_opt("boundaryLoop", &RuntimeType::string(), exec)?;
    let loop_filter = match loop_filter.as_deref() {
        None => None,
        Some(_) if !is_boundary => return Err(query_error(args.source_range, "boundaryLoop requires boundaryOf.")),
        Some("outer") => Some(FilteredEdgeSelection::OuterBoundary),
        Some("inner") => Some(FilteredEdgeSelection::InnerBoundary),
        Some(_) => {
            return Err(query_error(
                args.source_range,
                "Expected OUTER or INNER for boundaryLoop.",
            ));
        }
    };
    let selection = selection.or(loop_filter);
    let filtered = selection.is_some();
    let edge_ids = if let Some(owner) = owner
        && !side_faces.iter().chain(&end_faces).any(Vec::is_empty)
    {
        if args.ctx.no_engine_commands().await {
            return Err(KclError::topology_query_requires_live_engine(args.source_range));
        }
        let meta = ModelingCmdMeta::from_args(exec, &args);
        if let Some(solid) = &solid {
            exec.flush_batch_for_solids(meta, std::slice::from_ref(solid.as_ref()))
                .await?;
        } else {
            exec.flush_batch_for_face_parent_solids(meta, &boundary_parents).await?;
        }
        let command = match selection {
            Some(selection) => ModelingCmd::from(
                mcmd::Solid3dResolveEdgeSelection::builder()
                    .object_id(owner)
                    .side_faces(side_faces)
                    .end_faces(end_faces)
                    .selection(selection)
                    .build(),
            ),
            None => ModelingCmd::from(
                mcmd::Solid3dResolveEdges::builder()
                    .object_id(owner)
                    .side_faces(side_faces)
                    .end_faces(end_faces)
                    .build(),
            ),
        };
        let response = exec
            .send_untracked_modeling_cmd(ModelingCmdMeta::from_args(exec, &args), command)
            .await?;
        match response {
            OkWebSocketResponseData::Modeling {
                modeling_response: OkModelingCmdResponse::Solid3dResolveEdges(edges),
                ..
            } if !filtered => edges.edge_ids,
            OkWebSocketResponseData::Modeling {
                modeling_response: OkModelingCmdResponse::Solid3dResolveEdgeSelection(edges),
                ..
            } if filtered => edges.edge_ids,
            _ => {
                return Err(KclError::new_engine(KclErrorDetails::new(
                    format!("Unexpected response to an edge query: {response:?}"),
                    vec![args.source_range],
                )));
            }
        }
    } else {
        Vec::new()
    };

    finish_query(
        edge_ids,
        if spatial { None } else { index },
        expect_candidate_count,
        expect_count,
        args.source_range,
    )
}

fn spatial_selection(
    exec: &mut ExecState,
    args: &Args,
    index: Option<usize>,
) -> Result<Option<FilteredEdgeSelection>, KclError> {
    let direction = RuntimeType::Array(Box::new(RuntimeType::count()), ArrayLen::Known(3));
    let along: Option<[TyF64; 3]> = args.get_kw_arg_opt("rimAlong", &direction, exec)?;
    let near: Option<[TyF64; 3]> = args.get_kw_arg_opt("near", &RuntimeType::point3d(), exec)?;
    let tolerance: Option<TyF64> = args.get_kw_arg_opt("tolerance", &RuntimeType::length(), exec)?;
    let to_length = |value: TyF64| {
        value
            .to_mm()
            .map(LengthUnit)
            .ok_or_else(|| query_error(args.source_range, "Expected a length."))
    };
    match (along, near) {
        (Some(_), Some(_)) => Err(query_error(
            args.source_range,
            "Use either rimAlong or near in an edge query.",
        )),
        (None, None) if tolerance.is_some() => Err(query_error(
            args.source_range,
            "Edge query tolerance requires rimAlong or near.",
        )),
        (None, None) => Ok(None),
        (Some([x, y, z]), None) => {
            let index = index.ok_or_else(|| query_error(args.source_range, "rimAlong requires a rim index."))?;
            Ok(Some(FilteredEdgeSelection::RimAlong {
                direction: [x.n, y.n, z.n].into(),
                index: index as u32,
                tolerance: tolerance.map(to_length).transpose()?.unwrap_or(LengthUnit(1e-5)),
            }))
        }
        (None, Some([x, y, z])) => {
            if index.is_some() {
                return Err(query_error(
                    args.source_range,
                    "near selects one edge and cannot be used with index.",
                ));
            }
            Ok(Some(FilteredEdgeSelection::EdgeNear {
                point: [to_length(x)?, to_length(y)?, to_length(z)?].into(),
                tolerance: tolerance.map(to_length).transpose()?.unwrap_or(LengthUnit(1e-5)),
            }))
        }
    }
}

fn face_groups(groups: Vec<KclValue>, solid_id: Uuid, range: SourceRange) -> Result<Vec<Vec<Uuid>>, KclError> {
    groups
        .into_iter()
        .map(|group| {
            group
                .into_array()
                .into_iter()
                .map(|face| match face {
                    KclValue::Face { value } if value.parent_solid.solid_id == solid_id => Ok(value.id),
                    KclValue::Face { .. } => {
                        Err(query_error(range, "Edge query faces must belong to the queried solid."))
                    }
                    _ => Err(query_error(range, "Expected a set of faces.")),
                })
                .collect()
        })
        .collect()
}

fn optional_count(arg: &str, exec: &mut ExecState, args: &Args) -> Result<Option<usize>, KclError> {
    let value: Option<TyF64> = args.get_kw_arg_opt(arg, &RuntimeType::count(), exec)?;
    value
        .map(|count| {
            crate::try_f64_to_u32(count.n)
                .map(|count| count as usize)
                .ok_or_else(|| {
                    query_error(
                        args.source_range,
                        format!("Expected a nonnegative whole number for {arg}."),
                    )
                })
        })
        .transpose()
}

fn finish_query(
    edge_ids: Vec<Uuid>,
    index: Option<usize>,
    expect_candidate_count: Option<usize>,
    expect_count: Option<usize>,
    range: SourceRange,
) -> Result<KclValue, KclError> {
    if let Some(count) = expect_candidate_count
        && edge_ids.len() != count
    {
        return Err(query_error(
            range,
            format!(
                "Expected {count} candidate edge(s), but the query found {} before indexing.",
                edge_ids.len()
            ),
        ));
    }
    let edge_ids = match index {
        Some(index) => edge_ids.get(index).copied().into_iter().collect(),
        None => edge_ids,
    };
    if let Some(count) = expect_count
        && edge_ids.len() != count
    {
        return Err(query_error(
            range,
            format!("Expected {count} edge(s), but the query returned {}.", edge_ids.len()),
        ));
    }
    Ok(KclValue::HomArray {
        value: edge_ids
            .into_iter()
            .map(|value| KclValue::Uuid {
                value,
                meta: vec![range.into()],
            })
            .collect(),
        ty: RuntimeType::edge(),
    })
}

fn query_error(range: SourceRange, message: impl Into<String>) -> KclError {
    KclError::new_semantic(KclErrorDetails::new(message.into(), vec![range]))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::execution::parse_execute;

    #[test]
    fn edge_query_checks_counts_before_and_after_index_without_reordering() {
        let original = Uuid::from_u128(2);
        let second = Uuid::from_u128(1);
        let matches = [original, second];
        let range = SourceRange::default();
        let ids = |value: KclValue| {
            value
                .into_array()
                .into_iter()
                .map(|edge| match edge {
                    KclValue::Uuid { value, .. } => value,
                    _ => panic!("expected an Edge"),
                })
                .collect::<Vec<_>>()
        };
        assert_eq!(
            ids(finish_query(matches.to_vec(), None, None, None, range).unwrap()),
            matches
        );
        assert_eq!(
            ids(finish_query(matches.to_vec(), Some(1), Some(2), Some(1), range).unwrap()),
            [second]
        );
        assert!(ids(finish_query(matches.to_vec(), Some(2), Some(2), Some(0), range).unwrap()).is_empty());
        assert!(finish_query(matches.to_vec(), None, Some(2), Some(1), range).is_err());
        let error = finish_query(vec![second], Some(0), Some(2), Some(1), range).unwrap_err();
        assert!(error.message().contains("found 1 before indexing"));
    }

    #[tokio::test]
    async fn edge_query_does_not_need_engine_for_known_empty_faces() {
        let base = include_str!("../execution/topology_sources/two_cut.kcl")
            .split_once("toolSketch")
            .unwrap()
            .0
            .replace(
                "defaultLengthUnit = mm)",
                "defaultLengthUnit = mm, experimentalFeatures = allow)",
            );
        let program = format!(
            "{base}\nwalls = wallsOf(base, from = baseRegion)\nmissing = capsOf(base, from = extrudeIndex(1), side = END)\nresult = edgesOf(base, sideFaces = [walls, missing], expectCandidateCount = 0, expectCount = 0)"
        );
        let result = parse_execute(&program).await.unwrap();
        assert!(result.variable("result").into_array().is_empty());
    }
}
