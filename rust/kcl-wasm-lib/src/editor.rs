//! Transfer large editor results without a single, blocking JSON conversion.
//! Only the owned result is drained. The frontend and execution caches retain
//! their complete data, and the full scene-delta API stays available.
use std::collections::HashMap;
use std::mem;

use kcl_api::KclValueView;
use kcl_api::NodePath;
use kcl_api::Operation;
use kcl_api::artifact::Artifact;
use kcl_api::artifact::ArtifactGraph;
use kcl_lib::ExecOutcome;
use serde::Serialize;
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::JsFuture;

use crate::context::serialize_result;

// Array elements can include full solids, each with a sketch and its faces.
// These are item counts, not byte limits. Leave small collections in place.
const ARRAY_BATCH: usize = 32;
const BATCH: usize = 512;

// Pattern instances often point to exactly the same AST node. Send its steps
// once per batch and reconstruct independent paths on the JS side.
#[derive(Default)]
struct Paths {
    indices: HashMap<NodePath, usize>,
    values: Vec<NodePath>,
}

impl Paths {
    fn take(&mut self, path: &mut NodePath) -> usize {
        let path = mem::take(path);
        *self.indices.entry(path).or_insert_with_key(|key| {
            self.values.push(key.clone());
            self.values.len() - 1
        })
    }
}

async fn send(callback: &js_sys::Function, batch: impl Serialize) -> Result<(), JsValue> {
    let value = serialize_result(&batch)?;
    let result = callback.call1(&JsValue::UNDEFINED, &value)?;
    if let Ok(promise) = result.dyn_into::<js_sys::Promise>() {
        JsFuture::from(promise).await?;
    }
    Ok(())
}

pub(super) async fn transfer(mut outcome: ExecOutcome, callback: &js_sys::Function) -> Result<JsValue, JsValue> {
    // A single pattern can put thousands of fully described solids in a binding.
    for (name, variable) in &mut outcome.variables {
        if let KclValueView::HomArray { value } | KclValueView::Tuple { value } = variable
            && value.len() > ARRAY_BATCH
        {
            for chunk in value.chunks(ARRAY_BATCH) {
                send(callback, ("array", name, chunk)).await?;
            }
            *value = Vec::new();
        }
    }

    for (module, operations) in &mut outcome.operations.map {
        if operations.len() <= BATCH {
            continue;
        }
        for chunk in operations.chunks_mut(BATCH) {
            let mut paths = Paths::default();
            let mut indices = Vec::with_capacity(chunk.len());
            for op in &mut *chunk {
                let index = match op {
                    Operation::StdLibCall { node_path, .. }
                    | Operation::VariableDeclaration { node_path, .. }
                    | Operation::GroupBegin { node_path, .. }
                    | Operation::ModuleInstance { node_path, .. } => Some(paths.take(node_path)),
                    Operation::GroupEnd => None,
                };
                indices.push(index);
            }
            send(callback, ("operations", module, chunk, indices, paths.values)).await?;
        }
        *operations = Vec::new();
    }

    if outcome.artifact_graph.len() > BATCH {
        let (map, count) = outcome.artifact_graph.into_parts();
        outcome.artifact_graph = ArtifactGraph::from_parts(Default::default(), count);
        let mut entries = map.into_iter();
        while entries.len() > 0 {
            let mut paths = Paths::default();
            let mut chunk = Vec::with_capacity(BATCH);
            for (id, mut artifact) in entries.by_ref().take(BATCH) {
                let index = match &mut artifact {
                    Artifact::SketchBlockConstraint(a) => Some(paths.take(&mut a.code_ref.node_path)),
                    Artifact::Segment(a) => Some(paths.take(&mut a.code_ref.node_path)),
                    Artifact::SketchBlock(a) => Some(paths.take(&mut a.code_ref.node_path)),
                    Artifact::Path(a) => Some(paths.take(&mut a.code_ref.node_path)),
                    Artifact::Sweep(a) => Some(paths.take(&mut a.code_ref.node_path)),
                    Artifact::Plane(a) => Some(paths.take(&mut a.code_ref.node_path)),
                    Artifact::Pattern(a) => Some(paths.take(&mut a.code_ref.node_path)),
                    _ => None,
                };
                chunk.push((id, artifact, index));
            }
            send(callback, ("artifacts", chunk, paths.values)).await?;
        }
    }
    serialize_result(&outcome)
}
