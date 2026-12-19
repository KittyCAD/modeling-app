//! Durable state for evaluating an expression or an entrypoint sketch in a new mock context.

use std::collections::HashMap;
use std::sync::Arc;

use indexmap::IndexMap;
use kcl_api::Object;
use kcl_api::ObjectId;
use serde::Deserialize;
use serde::Serialize;

use super::KclValue;
use super::cache::SketchModeState;
use super::memory::ArenaCheckpoint;
use super::memory::CheckpointEnvironmentRef;
use super::memory::CheckpointValue;
use super::memory::Stack;
use super::state::ConstraintKey;
use super::state::ConstraintState;
use super::state::ModuleArtifactState;
use super::state::NotYetAdded;
use crate::KclError;
use crate::KclVersion;
use crate::ModuleId;
use crate::SourceRange;
use crate::modules::ModuleExecutionOutcome;
use crate::modules::ModuleInfo;
use crate::modules::ModulePath;
use crate::modules::ModuleRepr;
use crate::modules::ModuleSource;

// Both the stored scene and its lazily hydrated seed use this cache format.
pub(crate) const SKETCH_SNAPSHOT_HEADER: [u8; 4] = 4_u32.to_le_bytes();

#[derive(Serialize, Deserialize)]
struct RetainedMemory<Binding = CheckpointValue> {
    stack: ArenaCheckpoint<Binding>,
    modules: Vec<ModuleCheckpoint>,
    path_to_source_id: IndexMap<ModulePath, ModuleId>,
    id_to_source: IndexMap<ModuleId, ModuleSource>,
    never_type_ranges: IndexMap<ModuleId, Vec<SourceRange>>,
    constraint_state: IndexMap<ObjectId, IndexMap<ConstraintKey, ConstraintState>>,
    scene_objects: Vec<Object>,
    std_not_yet_added: IndexMap<String, NotYetAdded>,
    kcl_version: KclVersion,
}

#[derive(Serialize, Deserialize)]
struct CompactSketchMemory {
    retained: RetainedMemory<usize>,
    values: Vec<CheckpointValue>,
}

#[derive(Serialize, Deserialize)]
struct ModuleCheckpoint {
    id: ModuleId,
    path: ModulePath,
    is_kcl: bool,
    outcome: Option<ModuleOutcome>,
}

#[derive(Serialize, Deserialize)]
struct ModuleOutcome {
    last_expr: Option<CheckpointValue>,
    environment: CheckpointEnvironmentRef,
    exports: Vec<String>,
    artifacts: ModuleArtifactState,
    not_yet_added: IndexMap<String, NotYetAdded>,
}

impl ModuleCheckpoint {
    fn capture(info: &ModuleInfo) -> Result<Self, KclError> {
        let (is_kcl, outcome) = match &info.repr {
            ModuleRepr::Root => (false, None),
            ModuleRepr::Kcl(_, outcome) => {
                let outcome = outcome.as_deref().map(ModuleOutcome::capture).transpose()?;
                (true, outcome)
            }
            other => {
                return Err(KclError::internal(format!(
                    "Unsupported checkpoint module {}: {other:?}",
                    info.path
                )));
            }
        };
        Ok(Self {
            id: info.id,
            path: info.path.clone(),
            is_kcl,
            outcome,
        })
    }

    fn restore(self, sources: &IndexMap<ModuleId, ModuleSource>) -> Result<ModuleInfo, KclError> {
        let repr = if self.is_kcl {
            let source = sources
                .get(&self.id)
                .ok_or_else(|| KclError::internal(format!("Missing checkpoint source for {}", self.path)))?;
            // Parsing recovers the AST and node paths. The cached module outcome
            // and environment are loaded separately, so the module is not evaluated.
            let (_, program, _) = crate::parsing::parse_str_syntax(&source.source, self.id, Default::default())?;
            let outcome = self.outcome.map(ModuleOutcome::restore).transpose()?.map(Arc::new);
            ModuleRepr::Kcl(Arc::new(program), outcome)
        } else {
            ModuleRepr::Root
        };
        Ok(ModuleInfo {
            id: self.id,
            path: self.path,
            repr,
        })
    }
}

impl ModuleOutcome {
    fn capture(outcome: &ModuleExecutionOutcome) -> Result<Self, KclError> {
        if !outcome.artifacts.unprocessed_commands.is_empty()
            || !outcome.artifacts.pending_edge_refactor_metadata.is_empty()
        {
            return Err(KclError::internal(
                "Checkpoint module has unfinished modeling artifacts".to_owned(),
            ));
        }
        Ok(Self {
            last_expr: outcome.last_expr.as_ref().map(CheckpointValue::capture).transpose()?,
            environment: CheckpointEnvironmentRef(outcome.environment),
            exports: outcome.exports.clone(),
            artifacts: outcome.artifacts.clone(),
            not_yet_added: outcome.not_yet_added.clone(),
        })
    }

    fn restore(self) -> Result<ModuleExecutionOutcome, KclError> {
        Ok(ModuleExecutionOutcome {
            last_expr: self.last_expr.map(CheckpointValue::restore).transpose()?,
            environment: self.environment.0,
            exports: self.exports,
            artifacts: self.artifacts,
            not_yet_added: self.not_yet_added,
        })
    }
}

impl RetainedMemory {
    fn compact_for_sketch(&mut self) -> Result<(), KclError> {
        let mut roots = Vec::new();
        for module in &self.modules {
            if let Some(outcome) = &module.outcome {
                roots.push(outcome.environment.0);
                if let Some(value) = &outcome.last_expr {
                    value.collect_environments(&mut roots);
                }
            }
        }
        self.stack.retain_reachable(roots)
    }
}

impl<Binding> RetainedMemory<Binding> {
    fn map_bindings<Out>(
        self,
        map: impl FnMut(Binding) -> Result<Out, KclError>,
    ) -> Result<RetainedMemory<Out>, KclError> {
        Ok(RetainedMemory {
            stack: self.stack.map_values(map)?,
            modules: self.modules,
            path_to_source_id: self.path_to_source_id,
            id_to_source: self.id_to_source,
            never_type_ranges: self.never_type_ranges,
            constraint_state: self.constraint_state,
            scene_objects: self.scene_objects,
            std_not_yet_added: self.std_not_yet_added,
            kcl_version: self.kcl_version,
        })
    }
}

impl CompactSketchMemory {
    fn capture(mut source: RetainedMemory) -> Result<Self, KclError> {
        source.compact_for_sketch()?;
        let mut indices = HashMap::new();
        let mut values = Vec::new();
        let retained = source.map_bindings(|value| {
            let key = rmp_serde::to_vec_named(&value).map_err(codec_error)?;
            Ok(*indices.entry(key).or_insert_with(|| {
                let index = values.len();
                values.push(value);
                index
            }))
        })?;
        Ok(Self { retained, values })
    }

    fn decode_values(self) -> Result<RetainedMemory<KclValue>, KclError> {
        let values = self
            .values
            .into_iter()
            .map(CheckpointValue::restore)
            .collect::<Result<Vec<_>, _>>()?;
        self.retained.map_bindings(|index| {
            values
                .get(index)
                .cloned()
                .ok_or_else(|| KclError::internal(format!("Invalid sketch binding index {index}")))
        })
    }
}

pub(crate) fn encode_sketch_seed(state: SketchModeState) -> Result<Vec<u8>, KclError> {
    let snapshot = capture_retained_memory(state)?;
    encode(&CompactSketchMemory::capture(snapshot)?).map_err(codec_error)
}

fn capture_retained_memory(state: SketchModeState) -> Result<RetainedMemory, KclError> {
    Ok(RetainedMemory {
        stack: state.stack.capture_checkpoint()?,
        modules: state
            .module_infos
            .values()
            .map(ModuleCheckpoint::capture)
            .collect::<Result<_, _>>()?,
        path_to_source_id: state.path_to_source_id,
        id_to_source: state.id_to_source,
        never_type_ranges: state.never_type_ranges,
        constraint_state: state.constraint_state,
        scene_objects: state.scene_objects,
        std_not_yet_added: state.std_not_yet_added,
        kcl_version: state.kcl_version,
    })
}

pub(crate) fn decode_sketch_seed(bytes: &[u8]) -> Result<SketchModeState, KclError> {
    let payload = bytes
        .strip_prefix(&SKETCH_SNAPSHOT_HEADER)
        .ok_or_else(|| KclError::internal("Unsupported sketch snapshot version".to_owned()))?;
    let snapshot: CompactSketchMemory = decode(payload)?;
    let snapshot = snapshot.decode_values()?;
    Ok(SketchModeState {
        stack: Stack::restore_checkpoint(snapshot.stack, Ok)?,
        module_infos: snapshot
            .modules
            .into_iter()
            .map(|module| Ok((module.id, module.restore(&snapshot.id_to_source)?)))
            .collect::<Result<_, KclError>>()?,
        path_to_source_id: snapshot.path_to_source_id,
        id_to_source: snapshot.id_to_source,
        never_type_ranges: snapshot.never_type_ranges,
        constraint_state: snapshot.constraint_state,
        scene_objects: snapshot.scene_objects,
        std_not_yet_added: snapshot.std_not_yet_added,
        kcl_version: snapshot.kcl_version,
    })
}

fn codec_error(error: impl std::fmt::Display) -> KclError {
    KclError::internal(format!("Retained KCL memory: {error}"))
}

fn decode<'de, T: Deserialize<'de>>(bytes: &'de [u8]) -> Result<T, KclError> {
    let mut decoder = rmp_serde::Deserializer::from_read_ref(bytes);
    serde_path_to_error::deserialize(&mut decoder).map_err(codec_error)
}

// Internally tagged AST enums can flatten a node's own type tag into the same
// map. Serde writes the outer discriminant first. Keep it in the checkpoint
// so the decoder can identify the enum variant unambiguously.
fn encode(snapshot: &impl Serialize) -> anyhow::Result<Vec<u8>> {
    fn normalize(value: &mut rmpv::Value) {
        match value {
            rmpv::Value::Array(values) => values.iter_mut().for_each(normalize),
            rmpv::Value::Map(entries) => {
                let mut type_seen = false;
                entries.retain_mut(|(key, value)| {
                    if key.as_str() == Some("type") {
                        if type_seen {
                            return false;
                        }
                        type_seen = true;
                    }
                    normalize(value);
                    true
                });
            }
            _ => {}
        }
    }

    let encoded = rmp_serde::to_vec_named(snapshot)?;
    let mut value = rmpv::decode::read_value(&mut encoded.as_slice())?;
    normalize(&mut value);
    let mut bytes = Vec::with_capacity(SKETCH_SNAPSHOT_HEADER.len() + encoded.len());
    bytes.extend_from_slice(&SKETCH_SNAPSHOT_HEADER);
    rmpv::encode::write_value(&mut bytes, &value)?;
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Program;
    use crate::execution::ExecutorContext;
    use crate::execution::KclValueView;
    use crate::execution::MockConfig;

    #[tokio::test]
    async fn sketch_seed_restores_distinct_closures_in_a_new_arena() {
        let (bytes, original_arena) = {
            let ctx = ExecutorContext::new_mock(None).await;
            let program = Program::parse_no_errs(
                r#"
@settings(kclVersion = 3.0)
fn makeClosure(@offset: number) {
    fn addOffset(@input: number): number { return input + offset }
    return addOffset
}
first = makeClosure(37)
second = makeClosure(-12)
"#,
            )
            .unwrap();
            ctx.run_mock(&program, &MockConfig::default()).await.unwrap();
            let state = ctx.cache.read_old_memory().await.unwrap();
            let original_arena = Arc::downgrade(&state.stack.memory);
            let bytes = ctx.cache.export_sketch_checkpoint().await.unwrap().unwrap();
            ctx.close().await;
            (bytes, original_arena)
        };
        assert!(original_arena.upgrade().is_none());

        let ctx = ExecutorContext::new_mock(None).await;
        ctx.cache.restore_sketch_checkpoint(&bytes).await.unwrap();
        let calls = Program::parse_no_errs(
            r#"
@settings(kclVersion = 3.0)
offset = 100
firstResult = first(5)
secondResult = second(5)
"#,
        )
        .unwrap();
        let outcome = ctx
            .run_mock(
                &calls,
                &MockConfig {
                    use_prev_memory: true,
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        for (name, expected) in [("firstResult", 42.0), ("secondResult", -7.0)] {
            let Some(KclValueView::Number { value, .. }) = outcome.variables.get(name) else {
                panic!("expected a numeric result for {name}");
            };
            assert_eq!(*value, expected, "{name} should use its own captured offset");
        }
        ctx.close().await;
    }

    #[test]
    fn sketch_seed_rejects_unknown_version_before_decoding() {
        let mut bytes = SKETCH_SNAPSHOT_HEADER.to_vec();
        bytes[0] ^= 1;
        bytes.push(0xc1); // Reserved MessagePack marker.
        let error = decode_sketch_seed(&bytes).unwrap_err();
        assert!(error.to_string().contains("Unsupported sketch snapshot version"));

        bytes[..SKETCH_SNAPSHOT_HEADER.len()].copy_from_slice(&SKETCH_SNAPSHOT_HEADER);
        let error = decode_sketch_seed(&bytes).unwrap_err();
        assert!(error.to_string().contains("Retained KCL memory"));
    }
}
