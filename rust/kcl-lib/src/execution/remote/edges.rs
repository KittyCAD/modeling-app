//! Editor preflight can defer edge identities until Engine returns the project.
//! Never publish the provisional helper IDs in sketch memory or code actions.

use std::collections::HashMap;

use indexmap::IndexMap;
use kcl_api::ArtifactId;
use kcl_api::KclValueView;
use kcl_api::OpKclValue;
use kcl_api::Operation;
use kcl_api::artifact::Artifact;
use kcl_api::artifact::ArtifactGraph;
use uuid::Uuid;

use super::ExecOutcome;
use super::ExecState;
use crate::SourceRange;
use crate::execution::DirectTagFilletMeta;
use crate::execution::DirectTagFilletTagEntry;
use crate::execution::EdgeRefactorMeta;
use crate::execution::EdgeRefactorStdlibFn;
use crate::execution::RefactorMetadata;
use crate::std::fillet::EdgeReference;

#[derive(Clone, Debug)]
enum Input {
    Tag(String),
    Helper(Uuid),
}

#[derive(Clone, Debug, Default)]
pub(in crate::execution) struct ReplayEdges {
    answers: IndexMap<SourceRange, Uuid>,
    helpers: IndexMap<SourceRange, (EdgeRefactorStdlibFn, Uuid)>,
    cuts: IndexMap<SourceRange, Vec<Input>>,
}

impl ExecState {
    pub(crate) fn mock_edge(&mut self, call: SourceRange, function: EdgeRefactorStdlibFn, provisional: Uuid) -> Uuid {
        let Some(replay) = &mut self.global.replay_edges else {
            self.mark_estimated_geometry();
            return provisional;
        };
        let id = replay.answers.get(&call).copied().unwrap_or(provisional);
        // One code action per source range. Repeated evaluations may refer to different bodies.
        if replay.helpers.insert(call, (function, id)).is_some() {
            self.mark_estimated_geometry();
        }
        id
    }

    pub(crate) fn defer_cut_faces(&mut self, call: SourceRange, edge: &EdgeReference) -> bool {
        let Some(replay) = &mut self.global.replay_edges else {
            return false;
        };
        let input = match edge {
            // A split region has more segments than the single ID in an operation argument.
            EdgeReference::Tag(t) if t.get_all_cur_info().len() == 1 => Input::Tag(t.value.clone()),
            EdgeReference::Uuid(id) if replay.helpers.values().any(|(_, helper)| id == helper) => Input::Helper(*id),
            _ => return false,
        };
        replay.cuts.entry(call).or_default().push(input);
        true
    }
}

#[derive(Default, PartialEq)]
pub(super) struct ResolvedEdges {
    pub(super) answers: IndexMap<SourceRange, Uuid>,
    pub(super) metadata: Vec<RefactorMetadata>,
}

impl ReplayEdges {
    pub(super) fn new(answers: IndexMap<SourceRange, Uuid>) -> Self {
        Self {
            answers,
            ..Default::default()
        }
    }

    /// Pair each call with its evaluated Engine arguments. A multi-edge cut's
    /// artifact alone only identifies the first consumed edge.
    pub(super) fn resolve(mut self, local: &ExecOutcome, remote: &ExecOutcome) -> Option<ResolvedEdges> {
        let mut result = ResolvedEdges::default();
        if self.helpers.is_empty() && self.cuts.is_empty() {
            return Some(result);
        }

        let mut bindings = IndexMap::new();
        let mut bind = |id, actual| {
            if let Some(previous) = bindings.insert(id, actual) {
                return (previous == actual).then_some(());
            }
            Some(())
        };
        for (name, value) in &local.variables {
            if let KclValueView::Uuid { value: id } = value {
                let KclValueView::Uuid { value: actual } = remote.variables.get(name)? else {
                    return None;
                };
                bind(*id, *actual)?;
            }
        }
        let graph = &remote.artifact_graph;
        // Side faces alone cannot distinguish split edges. The project response
        // does not include the end faces needed to disambiguate those edits.
        let mut counts = HashMap::new();
        for mut pair in graph.values().filter_map(side_faces) {
            pair.sort_unstable();
            *counts.entry(pair).or_insert(0) += 1;
        }
        let adjacent_faces = |id| {
            let pair = adjacent_faces(graph, id)?;
            let mut key = pair.map(ArtifactId::from);
            key.sort_unstable();
            (counts.get(&key) == Some(&1)).then_some(pair)
        };
        for op in remote.operations.values().flatten() {
            let Operation::StdLibCall {
                name,
                labeled_args,
                source_range,
                is_error: false,
                ..
            } = op
            else {
                continue;
            };
            if !matches!(name.as_str(), "fillet" | "chamfer") {
                continue;
            }
            let Some(inputs) = self.cuts.swap_remove(source_range) else {
                continue;
            };
            let args = match labeled_args.get("tags")?.value() {
                OpKclValue::Array { value } => value.as_slice(),
                value => std::slice::from_ref(value),
            };
            if inputs.len() != args.len() {
                return None;
            }
            let mut tags = Vec::new();
            for (input, arg) in inputs.into_iter().zip(args) {
                match (input, arg) {
                    (
                        Input::Tag(tag),
                        OpKclValue::TagIdentifier {
                            value,
                            artifact_id: Some(edge),
                        },
                    ) if tag == *value => {
                        tags.push(DirectTagFilletTagEntry {
                            tag_identifier: tag,
                            edge_id: edge.into(),
                            face_ids: adjacent_faces(*edge)?,
                        });
                    }
                    (Input::Helper(id), OpKclValue::Uuid { value }) => bind(id, *value)?,
                    _ => return None,
                }
            }
            if !tags.is_empty() {
                result
                    .metadata
                    .push(RefactorMetadata::DirectTagFillet(DirectTagFilletMeta {
                        call_source_range: *source_range,
                        tags,
                    }));
            }
        }
        if !self.cuts.is_empty() {
            return None;
        }
        for (source_range, (stdlib_fn, id)) in self.helpers {
            let edge_id = *bindings.get(&id)?;
            result.answers.insert(source_range, edge_id);
            result
                .metadata
                .push(RefactorMetadata::EdgeRefactor(Box::new(EdgeRefactorMeta {
                    edge_id,
                    face_ids: adjacent_faces(edge_id.into())?,
                    end_face_ids: Vec::new(),
                    source_range,
                    stdlib_fn,
                })));
        }
        Some(result)
    }
}

fn side_faces(artifact: &Artifact) -> Option<[ArtifactId; 2]> {
    let faces = match artifact {
        Artifact::Segment(segment) => &segment.common_surface_ids,
        Artifact::SweepEdge(edge) => &edge.common_surface_ids,
        _ => return None,
    };
    faces.as_slice().try_into().ok()
}

fn adjacent_faces(graph: &ArtifactGraph, id: ArtifactId) -> Option<[Uuid; 2]> {
    let edge = graph.get(&id)?;
    let [a, b] = side_faces(edge)?;
    if [id, a, b].contains(&ArtifactId::placeholder()) || edge.id() != id {
        return None;
    }
    let sweep = |face| match graph.get(&face)? {
        Artifact::Wall(wall) => Some(wall.sweep_id),
        Artifact::Cap(cap) => Some(cap.sweep_id),
        _ => None,
    };
    let owner = sweep(a)?;
    if a == b || owner != sweep(b)? {
        return None;
    }
    match edge {
        Artifact::Segment(segment) if segment.surface_id.is_some_and(|wall| wall == a || wall == b) => {}
        Artifact::SweepEdge(edge) if edge.sweep_id == owner => {}
        _ => return None,
    }
    Some([a.into(), b.into()])
}
