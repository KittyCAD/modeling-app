//! Resolve provisional editor edge identities from the Engine response.
//! Never publish the provisional helper IDs in sketch memory or code actions.

use std::collections::HashMap;
use std::collections::HashSet;

use indexmap::IndexMap;
use indexmap::map::Entry;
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
    // Membership is by ID, but distinct call sites may resolve to the same edge.
    helper_ids: HashSet<Uuid>,
    cuts: IndexMap<SourceRange, Vec<Input>>,
    axes: HashMap<SourceRange, (&'static str, Uuid)>,
}

impl ExecState {
    pub(crate) fn mock_edge(&mut self, call: SourceRange, function: EdgeRefactorStdlibFn, provisional: Uuid) -> Uuid {
        let Some(replay) = &mut self.global.replay_edges else {
            self.mark_estimated_geometry();
            return provisional;
        };
        let id = replay.answers.get(&call).copied().unwrap_or(provisional);
        // One code action per source range. Repeated evaluations may refer to different bodies.
        if let Entry::Vacant(slot) = replay.helpers.entry(call) {
            slot.insert((function, id));
            replay.helper_ids.insert(id);
        } else {
            self.mark_estimated_geometry();
        }
        id
    }

    // An inline helper has no variable binding. Its consuming operation holds
    // the evaluated edge ID, including when the axis is used through an alias.
    pub(crate) fn defer_axis(&mut self, call: SourceRange, name: &'static str, axis: &crate::execution::KclValue) {
        if let Some(replay) = &mut self.global.replay_edges
            && let crate::execution::KclValue::Uuid { value, .. } = axis
            && replay.helper_ids.contains(value)
            && replay.axes.insert(call, (name, *value)).is_some()
        {
            self.mark_estimated_geometry();
        }
    }

    pub(crate) fn defer_cut_faces(&mut self, call: SourceRange, edge: &EdgeReference) -> bool {
        let Some(replay) = &mut self.global.replay_edges else {
            return false;
        };
        let input = match edge {
            // A split region has more segments than the single ID in an operation argument.
            EdgeReference::Tag(t) if t.get_all_cur_info().len() == 1 => Input::Tag(t.value.clone()),
            EdgeReference::Uuid(id) if replay.helper_ids.contains(id) => Input::Helper(*id),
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
    pub(super) fn resolve(
        mut self,
        local: &ExecOutcome,
        remote: &ExecOutcome,
        pairs: &mut FacePairs,
    ) -> Option<ResolvedEdges> {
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
        let mut faces_for = |id| {
            let faces = adjacent_faces(&remote.artifact_graph, id)?;
            pairs.track(faces);
            Some(faces)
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
            if let Some((consumer, id)) = self.axes.remove(source_range) {
                let OpKclValue::Uuid { value } = labeled_args.get("axis")?.value() else {
                    return None;
                };
                if consumer != name {
                    return None;
                }
                bind(id, *value)?;
                continue;
            }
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
                            face_ids: faces_for(*edge)?,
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
        if !self.cuts.is_empty() || !self.axes.is_empty() {
            return None;
        }
        for (source_range, (stdlib_fn, id)) in self.helpers {
            let edge_id = *bindings.get(&id)?;
            result.answers.insert(source_range, edge_id);
            result
                .metadata
                .push(RefactorMetadata::EdgeRefactor(Box::new(EdgeRefactorMeta {
                    edge_id,
                    face_ids: faces_for(edge_id.into())?,
                    end_face_ids: Vec::new(),
                    source_range,
                    stdlib_fn,
                })));
        }
        Some(result)
    }
}

// A split edge can have the same side faces as another edge anywhere in the
// graph. Count only requested pairs during the existing named-view walk.
#[derive(Default)]
pub(super) struct FacePairs(HashMap<[ArtifactId; 2], usize>);

impl FacePairs {
    pub(super) fn track(&mut self, faces: [Uuid; 2]) {
        let mut key = faces.map(ArtifactId::from);
        key.sort_unstable();
        self.0.insert(key, 0);
    }

    pub(super) fn observe(&mut self, artifact: &Artifact) {
        if self.0.is_empty() {
            return;
        }
        if let Some(mut key) = side_faces(artifact) {
            key.sort_unstable();
            if let Some(count) = self.0.get_mut(&key) {
                *count += 1;
            }
        }
    }

    pub(super) fn unique(&self) -> bool {
        self.0.values().all(|&n| n == 1)
    }
}

#[cfg(test)]
std::thread_local! {
    pub(super) static FACE_READS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

fn side_faces(artifact: &Artifact) -> Option<[ArtifactId; 2]> {
    #[cfg(test)]
    FACE_READS.set(FACE_READS.get() + 1);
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

#[cfg(all(test, not(target_arch = "wasm32")))]
#[tokio::test]
async fn indexes_helper_ids_on_both_passes_without_collapsing_call_sites() {
    use crate::execution::ExecutorContext;
    use crate::execution::MockConfig;

    const N: usize = 10_000;
    let ctx = ExecutorContext::new_mock(None).await;
    let call = |i| SourceRange::from([i, i + 1, 0]);
    let provisional = |i: usize| Uuid::from_u128(i as u128 + 1);
    let resolved = |i: usize| Uuid::from_u128((N + i + 1) as u128);
    let mut answers = IndexMap::new();
    for pass in 0..2 {
        let mut state = ExecState::new_mock(&ctx, &MockConfig::default());
        state.global.replay_edges = Some(Box::new(ReplayEdges::new(answers)));
        let expected = |i| if pass == 0 { provisional(i) } else { resolved(i) };
        for i in 0..N {
            let id = state.mock_edge(call(i), EdgeRefactorStdlibFn::GetCommonEdge, provisional(i));
            assert_eq!(id, expected(i));
        }
        let cut = call(N + 1);
        for i in (0..N).rev() {
            assert!(state.defer_cut_faces(cut, &EdgeReference::Uuid(expected(i))));
        }
        assert!(state.defer_cut_faces(cut, &EdgeReference::Uuid(expected(0))));
        assert!(!state.defer_cut_faces(cut, &EdgeReference::Uuid(Uuid::nil())));
        if pass == 1 {
            assert!(!state.defer_cut_faces(cut, &EdgeReference::Uuid(provisional(0))));
            assert_eq!(
                state.mock_edge(call(N), EdgeRefactorStdlibFn::GetOppositeEdge, provisional(N)),
                resolved(0)
            );
        }
        let replay = state.global.replay_edges.as_ref().unwrap();
        assert_eq!(replay.helper_ids.len(), N);
        assert!(replay.helpers.keys().copied().eq((0..N + pass).map(call)));
        assert_eq!(replay.cuts[&cut].len(), N + 1);
        for (input, i) in replay.cuts[&cut].iter().zip((0..N).rev().chain([0])) {
            assert!(matches!(input, Input::Helper(id) if *id == expected(i)));
        }
        assert!(!state.global.estimated_geometry);
        state.mock_edge(call(0), EdgeRefactorStdlibFn::GetCommonEdge, provisional(N));
        assert!(state.global.estimated_geometry);
        answers = (0..=N).map(|i| (call(i), resolved(i % N))).collect();
    }
}

#[test]
fn counts_only_requested_pairs_and_rejects_a_distant_split_edge() {
    use kcl_api::artifact::SweepEdge;
    use kcl_api::artifact::SweepEdgeSubType;

    let edge = |i: u128, a: u128, b: u128| {
        Artifact::SweepEdge(SweepEdge {
            id: Uuid::from_u128(i).into(),
            sub_type: SweepEdgeSubType::Opposite,
            seg_id: ArtifactId::placeholder(),
            cmd_id: Uuid::nil(),
            index: 0,
            sweep_id: ArtifactId::placeholder(),
            common_surface_ids: vec![Uuid::from_u128(a).into(), Uuid::from_u128(b).into()],
        })
    };
    let mut pairs = FacePairs::default();
    let faces = [Uuid::from_u128(1), Uuid::from_u128(2)];
    pairs.track(faces);
    pairs.track(faces);
    assert!(!pairs.unique());
    pairs.observe(&edge(1, 1, 2));
    for i in 2..10_000 {
        pairs.observe(&edge(i, i, i + 1));
    }
    assert_eq!(pairs.0.len(), 1);
    assert!(pairs.unique());
    pairs.observe(&edge(10_000, 2, 1));
    assert!(!pairs.unique());
}
