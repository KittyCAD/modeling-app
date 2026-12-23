//! Transfer large editor results without a single, blocking JSON conversion.
//! Only the owned result is drained. The frontend and execution caches retain
//! their complete data, and the full scene-delta API stays available.
use std::collections::HashMap;
use std::mem;

use kcl_api::ArtifactId;
use kcl_api::KclValueView;
use kcl_api::NodePath;
use kcl_api::ObjectId;
use kcl_api::Operation;
use kcl_api::SolidCreatorView;
use kcl_api::SolidView;
use kcl_api::artifact::Artifact;
use kcl_api::artifact::ArtifactGraph;
use kcl_api::artifact::CapSubType;
use kcl_api::artifact::CodeRef;
use kcl_api::artifact::SketchBlockConstraintType;
use kcl_lib::ExecOutcome;
use kcl_lib::SourceRange;
use serde::Serialize;
use uuid::Uuid;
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

// Pattern copies often differ only in the instance IDs. The original ID
// identifies a candidate, never proof that its geometry is still identical.
#[derive(Serialize)]
#[serde(untagged)]
enum ArrayItem<'a> {
    Value(&'a KclValueView),
    Instance(Uuid, Uuid, ArtifactId),
}

fn array_item<'a>(item: &'a mut KclValueView, templates: &mut HashMap<Uuid, &'a SolidView>) -> ArrayItem<'a> {
    if let KclValueView::Solid { value } = item
        && let SolidCreatorView::Sketch(sketch) = &mut value.creator
        && sketch.id == value.id
    {
        let original = value.original_id;
        if let Some(&base) = templates.get(&original) {
            // Compare the entire record with the three per-instance fields
            // normalized. Only the owned editor result is modified.
            let id = mem::replace(&mut value.id, base.id);
            let artifact = mem::replace(&mut value.artifact_id, base.artifact_id);
            sketch.id = base.id;
            if value.as_ref() == base {
                return ArrayItem::Instance(original, id, artifact);
            }
            value.id = id;
            value.artifact_id = artifact;
            if let SolidCreatorView::Sketch(sketch) = &mut value.creator {
                sketch.id = id;
            }
        }
        if let KclValueView::Solid { value } = &*item {
            templates.insert(original, value);
        }
    }
    ArrayItem::Value(item)
}

#[derive(Serialize)]
#[serde(untagged)]
enum OpItem<'a> {
    Value(&'a Operation),
    Repeat(usize),
}

// Only pack the common forms. Preserve unusual IDs, linked edge cuts,
// and every other variant through the ordinary artifact serializer.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
enum ArtifactItem<'a> {
    Constraint(
        ArtifactId,
        ObjectId,
        ObjectId,
        &'a SketchBlockConstraintType,
        SourceRange,
        usize,
    ),
    Segment(
        ArtifactId,
        ArtifactId,
        Option<ArtifactId>,
        Option<ArtifactId>,
        SourceRange,
        usize,
    ),
    Wall(ArtifactId, ArtifactId, ArtifactId, Uuid, SourceRange, usize),
    Cap(ArtifactId, CapSubType, ArtifactId, Uuid, SourceRange, usize),
    Full(Option<ArtifactId>, &'a Artifact, Option<usize>),
}

fn artifact_item<'a>(id: ArtifactId, artifact: &'a mut Artifact, paths: &mut Paths) -> ArtifactItem<'a> {
    if id != artifact.id() {
        return ArtifactItem::Full(Some(id), artifact, None);
    }
    // CodeRef serializes pathToNode as an empty array. Studio fills it from nodePath.
    let mut code = |r: &mut CodeRef| (r.range, paths.take(&mut r.node_path));
    let path = match artifact {
        Artifact::SketchBlockConstraint(a) => {
            let (range, path) = code(&mut a.code_ref);
            return ArtifactItem::Constraint(id, a.sketch_id, a.constraint_id, &a.constraint_type, range, path);
        }
        Artifact::Segment(a)
            if a.edge_ids.is_empty()
                && a.common_surface_ids.is_empty()
                && a.source_segment_id.is_none()
                && a.edge_cut_id.is_none() =>
        {
            let (range, path) = code(&mut a.code_ref);
            return ArtifactItem::Segment(id, a.path_id, a.original_seg_id, a.surface_id, range, path);
        }
        Artifact::Wall(a) if a.edge_cut_edge_ids.is_empty() && a.path_ids.is_empty() => {
            let (range, path) = code(&mut a.face_code_ref);
            return ArtifactItem::Wall(id, a.seg_id, a.sweep_id, a.cmd_id, range, path);
        }
        Artifact::Cap(a) if a.edge_cut_edge_ids.is_empty() && a.path_ids.is_empty() => {
            let (range, path) = code(&mut a.face_code_ref);
            return ArtifactItem::Cap(id, a.sub_type, a.sweep_id, a.cmd_id, range, path);
        }
        Artifact::Segment(a) => Some(paths.take(&mut a.code_ref.node_path)),
        Artifact::SketchBlock(a) => Some(paths.take(&mut a.code_ref.node_path)),
        Artifact::Path(a) => Some(paths.take(&mut a.code_ref.node_path)),
        Artifact::Sweep(a) => Some(paths.take(&mut a.code_ref.node_path)),
        Artifact::Plane(a) => Some(paths.take(&mut a.code_ref.node_path)),
        Artifact::Pattern(a) => Some(paths.take(&mut a.code_ref.node_path)),
        _ => None,
    };
    ArtifactItem::Full(None, artifact, path)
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
    // On a large scene even the smaller modules and array bindings can
    // add up to a multi-megabyte final conversion. Include them in batching
    // while preserving the single-call fast path for small projects.
    let large = outcome.artifact_graph.len() > BATCH;
    let array_limit = if large { 8 } else { ARRAY_BATCH };
    let module_limit = if large { 16 } else { BATCH };
    let mut arrays = Vec::new();
    for (name, variable) in &mut outcome.variables {
        if let KclValueView::HomArray { value } | KclValueView::Tuple { value } = variable
            && value.len() > array_limit
        {
            arrays.push((name, mem::take(value)));
        }
    }
    // Bindings can contain instances of the same body, so keep the templates
    // for this phase only. No cloned geometry is needed for the lookup.
    let mut templates = HashMap::new();
    for (name, values) in &mut arrays {
        for chunk in values.chunks_mut(ARRAY_BATCH) {
            let items: Vec<_> = chunk.iter_mut().map(|item| array_item(item, &mut templates)).collect();
            send(callback, ("array", &*name, items)).await?;
        }
    }
    drop(templates);
    drop(arrays);

    for (module, operations) in &mut outcome.operations.map {
        if operations.len() <= module_limit {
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
            // Reuse an operation only if its path AND its arguments match.
            let mut last = vec![None; paths.values.len() + 1];
            let mut items = Vec::with_capacity(chunk.len());
            for (i, (op, path)) in chunk.iter().zip(&indices).enumerate() {
                let slot = &mut last[path.unwrap_or(paths.values.len())];
                if let Some(j) = *slot
                    && chunk[j] == *op
                {
                    items.push(OpItem::Repeat(j));
                } else {
                    *slot = Some(i);
                    items.push(OpItem::Value(op));
                }
            }
            send(callback, ("operations", module, items, indices, paths.values)).await?;
        }
        *operations = Vec::new();
    }

    if large {
        let (mut map, count) = outcome.artifact_graph.into_parts();
        outcome.artifact_graph = ArtifactGraph::from_parts(Default::default(), count);
        let mut entries = map.iter_mut();
        while entries.len() > 0 {
            let mut paths = Paths::default();
            let chunk: Vec<_> = entries
                .by_ref()
                .take(BATCH)
                .map(|(id, artifact)| artifact_item(*id, artifact, &mut paths))
                .collect();
            send(callback, ("artifacts", chunk, paths.values)).await?;
        }
    }
    serialize_result(&outcome)
}
