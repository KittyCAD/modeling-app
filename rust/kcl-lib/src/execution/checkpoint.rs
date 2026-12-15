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
use super::kcl_value::FunctionBody;
use super::memory::ArenaCheckpoint;
use super::memory::CheckpointEnvironmentRef;
use super::memory::EnvironmentRef;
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

const VERSION: u32 = 3;

#[derive(Serialize, Deserialize)]
struct RetainedMemory<Binding = KclValue> {
    version: u32,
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
    values: Vec<KclValue>,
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
    last_expr: Option<KclValue>,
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
            last_expr: outcome.last_expr.clone(),
            environment: CheckpointEnvironmentRef(outcome.environment),
            exports: outcome.exports.clone(),
            artifacts: outcome.artifacts.clone(),
            not_yet_added: outcome.not_yet_added.clone(),
        })
    }

    fn restore(self) -> Result<ModuleExecutionOutcome, KclError> {
        Ok(ModuleExecutionOutcome {
            last_expr: self.last_expr,
            environment: self.environment.0,
            exports: self.exports,
            artifacts: self.artifacts,
            not_yet_added: self.not_yet_added,
        })
    }
}

fn collect_environments(value: &KclValue, pending: &mut Vec<EnvironmentRef>) {
    match value {
        KclValue::Function { value, .. } => {
            if let FunctionBody::Kcl(environment) = &value.body {
                pending.push(*environment);
            }
        }
        KclValue::Tuple { value, .. } | KclValue::HomArray { value, .. } => {
            for item in value {
                collect_environments(item, pending);
            }
        }
        KclValue::Object { value, .. } => {
            for item in value.values() {
                collect_environments(item, pending);
            }
        }
        _ => {}
    }
}

impl RetainedMemory {
    fn compact_for_sketch(&mut self) -> Result<(), KclError> {
        let mut roots = Vec::new();
        for module in &self.modules {
            if let Some(outcome) = &module.outcome {
                roots.push(outcome.environment.0);
                if let Some(value) = &outcome.last_expr {
                    collect_environments(value, &mut roots);
                }
            }
        }
        self.stack.retain_reachable(roots, collect_environments)
    }
}

impl<Binding> RetainedMemory<Binding> {
    fn map_bindings<Out>(
        self,
        map: impl FnMut(Binding) -> Result<Out, KclError>,
    ) -> Result<RetainedMemory<Out>, KclError> {
        Ok(RetainedMemory {
            version: self.version,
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
        let values = self.values;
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
        version: VERSION,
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
    let snapshot: CompactSketchMemory = decode(bytes)?;
    let snapshot = snapshot.decode_values()?;
    if snapshot.version != VERSION {
        return Err(KclError::internal("Unsupported retained KCL memory version".to_owned()));
    }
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
    let mut bytes = Vec::with_capacity(encoded.len());
    rmpv::encode::write_value(&mut bytes, &value)?;
    Ok(bytes)
}

#[cfg(test)]
mod benchmark {
    use std::time::Instant;

    use super::*;
    use crate::Program;
    use crate::execution::ExecutorContext;
    use crate::execution::ExecutorSettings;

    #[tokio::test]
    #[ignore = "requires a local Engine"]
    async fn sketch_codec_benchmark() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        let engine = std::env::var("SKETCH_BENCH_ENGINE").unwrap_or_else(|_| "http://127.0.0.1:8200".into());
        let mut client = kittycad::Client::new("localhost");
        client.set_base_url(engine);
        let filter = std::env::var("SKETCH_BENCH_FIXTURE").unwrap_or_default();
        for fixture in [
            "public/kcl-samples/cpu-cooler/main.kcl",
            "public/kcl-samples/cpu-cooler/motor.kcl",
            "e2e/playwright/fixtures/compact-sketch-stress/main.kcl",
        ] {
            if !fixture.contains(&filter) {
                continue;
            }
            let path = root.join(fixture).canonicalize().unwrap();
            let source = std::fs::read_to_string(&path).unwrap();
            let program = Program::parse_no_errs(&source).unwrap();
            let mut settings = ExecutorSettings {
                geometry_only: true,
                ..Default::default()
            };
            settings.with_current_file(path.to_str().unwrap().into());
            let ctx = ExecutorContext::new(&client, settings, program.language_version().unwrap())
                .await
                .unwrap();
            ctx.run_with_caching(program).await.unwrap();
            let state = ctx.cache.executed_sketch_memory().await.unwrap().unwrap();
            ctx.close().await;
            let mut encode_times = Vec::new();
            let mut decode_times = Vec::new();
            let mut size = 0;
            for iteration in 0..24 {
                let input = state.clone();
                let start = Instant::now();
                let bytes = encode_sketch_seed(input).unwrap_or_else(|e| panic!("{fixture}: {e:?}"));
                let encode = start.elapsed();
                let start = Instant::now();
                let restored = decode_sketch_seed(&bytes).unwrap_or_else(|e| panic!("{fixture}: {e:?}"));
                let decode = start.elapsed();
                assert_eq!(restored.scene_objects, state.scene_objects);
                assert_eq!(restored.path_to_source_id, state.path_to_source_id);
                if iteration >= 4 {
                    encode_times.push(encode.as_secs_f64() * 1_000.0);
                    decode_times.push(decode.as_secs_f64() * 1_000.0);
                }
                size = bytes.len();
            }
            encode_times.sort_by(f64::total_cmp);
            decode_times.sort_by(f64::total_cmp);
            let median = |samples: &[f64]| (samples[9] + samples[10]) / 2.0;
            eprintln!(
                "{fixture}: {size} bytes, encode {:.3} ms, decode {:.3} ms",
                median(&encode_times),
                median(&decode_times)
            );
        }
    }
}
