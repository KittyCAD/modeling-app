//! Experimental queries over the current body revision.

use indexmap::IndexMap;
use indexmap::IndexSet;
use kittycad_modeling_cmds::each_cmd as mcmd;
use kittycad_modeling_cmds::ok_response::OkModelingCmdResponse;
use kittycad_modeling_cmds::websocket::OkWebSocketResponseData;
use uuid::Uuid;

use super::Args;
use super::faces::face_for_id;
use super::sketch::FaceTag;
use super::sketch::StartOrEnd;
use crate::errors::KclError;
use crate::errors::KclErrorDetails;
use crate::execution::ArtifactId;
use crate::execution::ExecState;
use crate::execution::KclValue;
use crate::execution::ModelingCmdMeta;
use crate::execution::Segment;
use crate::execution::Solid;
use crate::execution::kcl_value::KclObjectKind;
use crate::execution::kcl_value::OperationTagTarget;
use crate::execution::topology_sources::BodyFaceSources;
use crate::execution::topology_sources::ExtrusionFaceRole;
use crate::execution::topology_sources::GeneratedFaceKind;
use crate::execution::topology_sources::SweepKind;
use crate::execution::types::ArrayLen;
use crate::execution::types::PrimitiveType;
use crate::execution::types::RuntimeType;

fn query_error(args: &Args, message: &str) -> KclError {
    KclError::new_semantic(KclErrorDetails::new(message.to_owned(), vec![args.source_range]))
}

fn live_sources<'a>(exec: &'a ExecState, body: &Solid, args: &Args) -> Result<&'a BodyFaceSources, KclError> {
    exec.body_face_sources(body).ok_or_else(|| {
        if args.ctx.is_mock() {
            KclError::topology_query_requires_live_engine(args.source_range)
        } else {
            query_error(args, "Face history is unavailable for this body revision.")
        }
    })
}

fn occurrence_index(index: f64, args: &Args) -> Result<usize, KclError> {
    crate::try_f64_to_u32(index)
        .map(|index| index as usize)
        .ok_or_else(|| query_error(args, "Expected a nonnegative whole operation index."))
}

fn expect_face_count(exec: &mut ExecState, args: &Args) -> Result<Option<u32>, KclError> {
    let count: Option<super::args::TyF64> = args.get_kw_arg_opt("expectCount", &RuntimeType::count(), exec)?;
    count
        .map(|count| {
            crate::try_f64_to_u32(count.n).ok_or_else(|| query_error(args, "Expected a nonnegative whole face count."))
        })
        .transpose()
}

fn check_face_count(args: &Args, expected: Option<u32>, actual: usize, kind: &str) -> Result<(), KclError> {
    if let Some(expected) = expected
        && actual != expected as usize
    {
        return Err(query_error(
            args,
            &format!("Expected {expected} {kind}, but the query returned {actual}."),
        ));
    }
    Ok(())
}

fn face_values(ids: IndexSet<Uuid>, solid: &Solid, exec: &mut ExecState, args: &Args) -> Result<KclValue, KclError> {
    let expected = expect_face_count(exec, args)?;
    check_face_count(args, expected, ids.len(), "face(s)")?;
    let value = ids
        .into_iter()
        .map(|id| face_for_id(solid, id, id.to_string(), exec, args).map(|value| KclValue::Face { value }))
        .collect::<Result<_, _>>()?;
    Ok(KclValue::HomArray {
        value,
        ty: RuntimeType::Primitive(PrimitiveType::Face),
    })
}

enum OperationFilter {
    Unscoped(Vec<ArtifactId>),
    Scoped(Vec<OperationTagTarget>),
}

impl OperationFilter {
    fn matches(&self, operation: ArtifactId, copy_occurrence: Option<Uuid>) -> bool {
        match self {
            Self::Unscoped(operations) => operations.contains(&operation),
            Self::Scoped(operations) => operations.contains(&OperationTagTarget {
                operation,
                copy_occurrence,
            }),
        }
    }
}

pub(super) fn walls_of(exec: &mut ExecState, args: Args) -> Result<KclValue, KclError> {
    let solid: Box<Solid> = args.get_unlabeled_kw_arg("solid", &RuntimeType::solid(), exec)?;
    let from: KclValue = args.get_kw_arg("from", &RuntimeType::any(), exec)?;
    let segment: Option<Segment> = args.get_kw_arg_opt("segment", &RuntimeType::segment(), exec)?;
    let profiles = if let Some(region) = from.as_sketch() {
        OperationFilter::Unscoped(vec![region.artifact_id])
    } else if let KclValue::Object {
        object_kind: KclObjectKind::OperationTag { operations },
        ..
    } = from
    {
        OperationFilter::Scoped(operations)
    } else {
        let index = source_index(exec, &args)?;
        let profiles = live_sources(exec, &solid, &args)?
            .live_wall_profiles()
            .get_index(index)
            .copied()
            .into_iter()
            .collect();
        OperationFilter::Unscoped(profiles)
    };
    let segment = segment.map(|segment| segment.id);
    let ids = live_sources(exec, &solid, &args)?
        .iter()
        .filter(|(source, _)| {
            (profiles.matches(source.profile, source.copy_occurrence)
                || (matches!(profiles, OperationFilter::Scoped(_))
                    && profiles.matches(source.occurrence, source.copy_occurrence)))
                && matches!(source.role, ExtrusionFaceRole::Wall { segment: id, .. } if segment.is_none_or(|segment| segment == id))
        })
        .flat_map(|(_, faces)| faces.iter().copied())
        .collect();
    face_values(ids, &solid, exec, &args)
}

pub(super) fn revolve_index(exec: &mut ExecState, args: Args) -> Result<KclValue, KclError> {
    let index: super::args::TyF64 = args.get_unlabeled_kw_arg("index", &RuntimeType::count(), exec)?;
    Ok(KclValue::Object {
        value: Default::default(),
        meta: vec![args.source_range.into()],
        constrainable: false,
        object_kind: KclObjectKind::RevolveIndex {
            index: occurrence_index(index.n, &args)?,
        },
    })
}

pub(super) fn caps_of(exec: &mut ExecState, args: Args) -> Result<KclValue, KclError> {
    let solid: Box<Solid> = args.get_unlabeled_kw_arg("solid", &RuntimeType::solid(), exec)?;
    let from: KclValue = args.get_kw_arg("from", &RuntimeType::any(), exec)?;
    let side: FaceTag = args.get_kw_arg("side", &RuntimeType::tagged_face(), exec)?;
    let role = match side {
        FaceTag::StartOrEnd(StartOrEnd::Start) => ExtrusionFaceRole::StartCap,
        FaceTag::StartOrEnd(StartOrEnd::End) => ExtrusionFaceRole::EndCap,
        FaceTag::Tag(_) => return Err(query_error(&args, "Expected START or END for the cap side.")),
    };
    let occurrences = match from {
        KclValue::Object {
            object_kind: KclObjectKind::OperationTag { operations },
            ..
        } => OperationFilter::Scoped(operations),
        from => {
            let (kind, index) = match from {
                KclValue::Object {
                    object_kind: KclObjectKind::RevolveIndex { index },
                    ..
                } => (SweepKind::Revolve, index),
                _ => (SweepKind::Extrude, source_index(exec, &args)?),
            };
            let occurrences = live_sources(exec, &solid, &args)?
                .live_sweeps(kind)
                .get_index(index)
                .copied()
                .into_iter()
                .collect();
            OperationFilter::Unscoped(occurrences)
        }
    };
    let sources = live_sources(exec, &solid, &args)?;
    let ids = sources
        .iter()
        .filter(|(source, _)| occurrences.matches(source.occurrence, source.copy_occurrence) && source.role == role)
        .flat_map(|(_, faces)| faces.iter().copied())
        .collect();
    face_values(ids, &solid, exec, &args)
}

pub(super) fn chamfer_index(exec: &mut ExecState, args: Args) -> Result<KclValue, KclError> {
    edge_cut_index(exec, args, |index| KclObjectKind::ChamferIndex { index })
}

pub(super) fn fillet_index(exec: &mut ExecState, args: Args) -> Result<KclValue, KclError> {
    edge_cut_index(exec, args, |index| KclObjectKind::FilletIndex { index })
}

fn edge_cut_index(
    exec: &mut ExecState,
    args: Args,
    kind: impl FnOnce(usize) -> KclObjectKind,
) -> Result<KclValue, KclError> {
    let index: super::args::TyF64 = args.get_unlabeled_kw_arg("index", &RuntimeType::count(), exec)?;
    Ok(KclValue::Object {
        value: Default::default(),
        meta: vec![args.source_range.into()],
        constrainable: false,
        object_kind: kind(occurrence_index(index.n, &args)?),
    })
}

pub(super) fn edge_cut_faces_of(exec: &mut ExecState, args: Args) -> Result<KclValue, KclError> {
    let solid: Box<Solid> = args.get_unlabeled_kw_arg("solid", &RuntimeType::solid(), exec)?;
    let from: KclValue = args.get_kw_arg("from", &RuntimeType::any(), exec)?;
    let sources = live_sources(exec, &solid, &args)?;
    let live_cuts = || {
        sources
            .generated_faces()
            .filter(|(source, _)| matches!(source.kind, GeneratedFaceKind::Chamfer | GeneratedFaceKind::Fillet))
    };
    let occurrence_by_index = |kind, index| {
        live_cuts()
            .filter(|(source, faces)| source.kind == kind && !faces.is_empty())
            .map(|(source, _)| source.occurrence)
            .collect::<IndexSet<_>>()
            .get_index(index)
            .copied()
            .into_iter()
            .collect::<Vec<_>>()
    };
    let occurrences = match from {
        KclValue::Object {
            object_kind: KclObjectKind::OperationTag { operations },
            ..
        } => OperationFilter::Scoped(operations),
        KclValue::Object {
            object_kind: KclObjectKind::ChamferIndex { index },
            ..
        } => OperationFilter::Unscoped(occurrence_by_index(GeneratedFaceKind::Chamfer, index)),
        KclValue::Object {
            object_kind: KclObjectKind::FilletIndex { index },
            ..
        } => OperationFilter::Unscoped(occurrence_by_index(GeneratedFaceKind::Fillet, index)),
        _ => {
            return Err(query_error(
                &args,
                "Expected a scoped edge cut tag, chamferIndex, or filletIndex.",
            ));
        }
    };
    let ids = live_cuts()
        .filter(|(source, _)| occurrences.matches(source.occurrence, source.copy_occurrence))
        .flat_map(|(_, faces)| faces.iter().copied())
        .collect();
    face_values(ids, &solid, exec, &args)
}

pub(super) async fn adjacent_faces(exec: &mut ExecState, args: Args) -> Result<KclValue, KclError> {
    let face_set = RuntimeType::Array(Box::new(RuntimeType::face()), ArrayLen::None);
    let candidates: Vec<KclValue> = args.get_unlabeled_kw_arg("faces", &face_set, exec)?;
    let neighbours: Vec<KclValue> = args.get_kw_arg("to", &face_set, exec)?;
    let expect_count = expect_face_count(exec, &args)?;
    let faces = |values: Vec<KclValue>| {
        values
            .into_iter()
            .map(|value| match value {
                KclValue::Face { value } => Ok(value),
                _ => Err(query_error(&args, "Expected a set of faces.")),
            })
            .collect::<Result<Vec<_>, _>>()
    };
    let candidates = faces(candidates)?;
    let mut neighbours_by_owner = IndexMap::<_, IndexSet<_>>::new();
    let mut parents = Vec::new();
    for face in faces(neighbours)? {
        neighbours_by_owner
            .entry(face.parent_solid.solid_id)
            .or_default()
            .insert(face.id);
        parents.push(face.parent_solid);
    }

    let mut seen = IndexSet::new();
    let mut queries = Vec::new();
    for face in candidates {
        let owner = face.parent_solid.solid_id;
        let Some(neighbours) = neighbours_by_owner.get(&owner) else {
            continue;
        };
        if !seen.insert((owner, face.id)) {
            continue;
        }
        let neighbours: Vec<_> = neighbours.iter().copied().filter(|id| *id != face.id).collect();
        if !neighbours.is_empty() {
            parents.push(face.parent_solid.clone());
            queries.push((face, neighbours));
        }
    }

    let mut value = Vec::new();
    if !queries.is_empty() {
        if args.ctx.no_engine_commands().await {
            return Err(KclError::topology_query_requires_live_engine(args.source_range));
        }
        exec.flush_batch_for_face_parent_solids(ModelingCmdMeta::from_args(exec, &args), &parents)
            .await?;
        for (face, neighbours) in queries {
            let command = mcmd::Solid3dResolveEdges::builder()
                .object_id(face.parent_solid.solid_id)
                .side_faces(vec![vec![face.id], neighbours])
                .build();
            let response = exec
                .send_untracked_modeling_cmd(ModelingCmdMeta::from_args(exec, &args), command.into())
                .await?;
            let OkWebSocketResponseData::Modeling {
                modeling_response: OkModelingCmdResponse::Solid3dResolveEdges(edges),
                ..
            } = response
            else {
                return Err(KclError::new_engine(KclErrorDetails::new(
                    format!("Unexpected response to a face adjacency query: {response:?}"),
                    vec![args.source_range],
                )));
            };
            if !edges.edge_ids.is_empty() {
                value.push(KclValue::Face { value: face });
            }
        }
    }
    check_face_count(&args, expect_count, value.len(), "adjacent face(s)")?;
    Ok(KclValue::HomArray {
        value,
        ty: RuntimeType::face(),
    })
}

fn source_index(exec: &mut ExecState, args: &Args) -> Result<usize, KclError> {
    let index: super::args::TyF64 = args.get_kw_arg("from", &RuntimeType::count(), exec)?;
    occurrence_index(index.n, args)
}

pub(super) fn inner_faces_of(exec: &mut ExecState, args: Args) -> Result<KclValue, KclError> {
    use crate::execution::types::ArrayLen;

    let solid: Box<Solid> = args.get_unlabeled_kw_arg("solid", &RuntimeType::solid(), exec)?;
    let corresponding_to: KclValue = args.get_kw_arg(
        "correspondingTo",
        &RuntimeType::Array(Box::new(RuntimeType::face()), ArrayLen::None),
        exec,
    )?;
    let sources: IndexSet<_> = corresponding_to
        .into_array()
        .into_iter()
        .map(|face| match face {
            KclValue::Face { value } => Ok((value.parent_solid.solid_id, value.id)),
            _ => Err(query_error(&args, "Expected a set of outside faces.")),
        })
        .collect::<Result<_, _>>()?;
    let ids = live_sources(exec, &solid, &args)?.shell_inner_faces(&sources);
    face_values(ids, &solid, exec, &args)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::execution::parse_execute;

    const CUBE: &str = include_str!("../execution/topology_sources/two_cut.kcl");

    fn cube() -> String {
        CUBE.split_once("toolSketch").unwrap().0.replace(
            "defaultLengthUnit = mm)",
            "defaultLengthUnit = mm, experimentalFeatures = allow)",
        )
    }

    #[tokio::test]
    async fn face_queries_return_sets_from_regions_and_indices() {
        let program = format!(
            "{}\n{}",
            cube(),
            r#"
named = wallsOf(base, from = baseRegion, segment = baseSketch.side0)
indexed = wallsOf(base, from = regionIndex(0), segment = baseSketch.side0)
caps = capsOf(base, from = extrudeIndex(0), side = END)
missing = capsOf(base, from = extrudeIndex(1), side = END)
sketch(on = caps[0]) {}
"#,
        );
        let result = parse_execute(&program).await.unwrap();
        let face_ids = |name| {
            result
                .variable(name)
                .into_array()
                .into_iter()
                .map(|face| match face {
                    KclValue::Face { value } => value.id,
                    _ => panic!("expected a Face in the query result"),
                })
                .collect::<Vec<_>>()
        };
        let named = face_ids("named");
        assert_eq!(named.len(), 1);
        assert_eq!(face_ids("indexed"), named);
        let base = result.variable("base");
        assert_eq!(face_ids("caps"), [base.as_solid().unwrap().end_cap_id.unwrap()]);
        assert!(face_ids("missing").is_empty());
    }

    #[tokio::test]
    async fn face_query_count_rejects_a_widened_flatness_selection() {
        let program = format!(
            "{}\nselection = wallsOf(base, from = baseRegion, expectCount = 1)",
            cube(),
        );
        let error = parse_execute(&program).await.unwrap_err();
        assert!(
            error
                .to_string()
                .contains("Expected 1 face(s), but the query returned 4.")
        );
    }

    #[tokio::test]
    async fn face_queries_use_scoped_tags_on_hidden_bodies() {
        let cube = cube()
            .replace("baseRegion = region(", "baseRegion = region(tag = $baseRegion, ")
            .replace("base = extrude(baseRegion,", "base = extrude(baseRegion, tag = $base,");
        // Scoped tags can have the same names as their lexical bindings.
        let result = parse_execute(&format!(
            "{cube}\n{}",
            r#"
before = wallsOf(base, from = base.tags.baseRegion, segment = baseSketch.side0)
hide(base)
after = wallsOf(base, from = base.tags.baseRegion, segment = baseSketch.side0)
cap = capsOf(base, from = base.tags.base, side = END)
sketch(on = cap) {}
"#,
        ))
        .await
        .unwrap();
        let id = |name| {
            let values = result.variable(name).into_array();
            let [KclValue::Face { value }] = values.as_slice() else {
                panic!("expected one face");
            };
            value.id
        };
        assert_eq!(id("before"), id("after"));
        assert_eq!(Some(id("cap")), result.variable("base").as_solid().unwrap().end_cap_id);
    }

    #[tokio::test]
    async fn face_queries_resolve_an_import_without_access_to_its_region() {
        let directory = tempfile::tempdir().unwrap();
        let library = CUBE
            .split_once("toolSketch")
            .unwrap()
            .0
            .replace(
                "defaultLengthUnit = mm)",
                "defaultLengthUnit = mm, experimentalFeatures = allow)",
            )
            .replace("baseRegion = region(", "baseRegion = region(tag = $section, ")
            .replace(
                "base = extrude(baseRegion,",
                "export base = extrude(baseRegion, tag = $sweep,",
            );
        tokio::fs::write(directory.path().join("library.kcl"), library)
            .await
            .unwrap();
        let program = r#"@settings(kclVersion = 3.0, experimentalFeatures = allow)
import base from "library.kcl"

walls = wallsOf(base, from = regionIndex(0))
caps = capsOf(base, from = extrudeIndex(0), side = END)
taggedWalls = wallsOf(base, from = base.tags.section)
taggedCaps = capsOf(base, from = base.tags.sweep, side = END)
sketch(on = caps) {}
"#;
        let result =
            crate::execution::parse_execute_with_project_dir(program, Some(crate::TypedPath(directory.path().into())))
                .await
                .unwrap();
        assert_eq!(result.variable("walls").into_array().len(), 4);
        let ids = |name| {
            result
                .variable(name)
                .into_array()
                .into_iter()
                .map(|face| match face {
                    KclValue::Face { value } => value.id,
                    _ => panic!("expected a face"),
                })
                .collect::<Vec<_>>()
        };
        assert_eq!(ids("walls"), ids("taggedWalls"));
        assert_eq!(ids("caps"), ids("taggedCaps"));
        let caps = result.variable("caps").into_array();
        let [KclValue::Face { value: cap }] = caps.as_slice() else {
            panic!("expected one cap");
        };
        let base = result.variable("base");
        let base = base.as_solid().unwrap();
        assert_eq!(Some(cap.id), base.end_cap_id);
        assert_eq!(cap.parent_solid.solid_id, base.id);
    }

    #[tokio::test]
    async fn sketch_support_requires_exactly_one_live_face() {
        let cube = cube();
        for (query, count) in [
            ("capsOf(base, from = extrudeIndex(1), side = END)", 0),
            ("wallsOf(base, from = baseRegion)", 4),
        ] {
            let error = parse_execute(&format!("{cube}\nsketch(on = {query}) {{}}"))
                .await
                .unwrap_err();
            assert!(error.to_string().contains(&format!("the query returned {count}")));
        }
    }

    #[tokio::test]
    async fn mock_defers_face_queries_when_history_is_unavailable() {
        let program = format!("{}\nresult = hollow(base, thickness = 1mm)", cube());
        for query in ["capsOf(result, from = extrudeIndex(0), side = END)", "result.tags"] {
            let error = parse_execute(&format!("{program}\nprobe = {query}")).await.unwrap_err();
            assert!(error.requires_live_topology());
        }
    }
}
