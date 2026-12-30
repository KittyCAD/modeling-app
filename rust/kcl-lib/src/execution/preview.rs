//! Solid ownership for a read-only exploded view of one installed engine scene.

use std::sync::Arc;
use std::sync::Mutex;

use indexmap::IndexMap;
use indexmap::IndexSet;
use itertools::Itertools;
use kcl_api::artifact::Artifact;
use uuid::Uuid;

use super::ExecOutcome;
use super::ExecState;
use super::ExecutionCallbacks;
use super::ExecutorContext;
use super::KclValue;
use super::ModuleId;
use super::ModulePath;
use super::SourceRange;
use super::TypedPath;
use crate::KclErrorWithOutputs;
use crate::modules::ModuleRepr;

fn collect_ids(value: &KclValue, ids: &mut IndexSet<Uuid>) {
    match value {
        KclValue::Solid { value } => {
            ids.insert(value.id);
            ids.insert(value.artifact_id.into());
        }
        KclValue::ImportedGeometry(value) => {
            ids.insert(value.id);
        }
        KclValue::Tuple { value, .. } | KclValue::HomArray { value, .. } => {
            for item in value {
                collect_ids(item, ids);
            }
        }
        KclValue::Object { value, .. } => {
            for (_, item) in value.iter().sorted_by(|(left, _), (right, _)| left.cmp(right)) {
                collect_ids(item, ids);
            }
        }
        _ => {}
    }
}

#[derive(Debug, Default)]
struct FactoryParts(Mutex<IndexMap<ModuleId, IndexSet<Uuid>>>);

impl ExecutionCallbacks for FactoryParts {
    fn on_function_result(&self, definition: SourceRange, value: &KclValue) {
        let mut parts = self.0.lock().unwrap_or_else(|err| err.into_inner());
        collect_ids(value, parts.entry(definition.module_id()).or_default());
    }
}

impl ExecutorContext {
    /// Evaluate a complete assembly on its own engine connection. Return candidate body IDs
    /// in the installed scene; the visual export determines which of them survived modeling.
    pub async fn assembly_preview(
        mut self,
        program: &crate::Program,
    ) -> Result<(ExecOutcome, IndexMap<TypedPath, IndexSet<Uuid>>), KclErrorWithOutputs> {
        let factories = Arc::new(FactoryParts::default());
        self.execution_callbacks = Some(factories.clone());
        self.cache.bust_cache().await;
        let mut state = ExecState::new(&self);
        self.send_clear_scene(Some(program.kcl_version), &mut state, SourceRange::default())
            .await
            .map_err(KclErrorWithOutputs::no_outputs)?;
        let (main, _) = self.run(program, &mut state).await?;

        let mut returned = std::mem::take(&mut *factories.0.lock().unwrap_or_else(|err| err.into_inner()));
        let mut result = IndexMap::new();
        let mut copies: IndexMap<Uuid, Vec<Uuid>> = IndexMap::new();
        let graph = &state.global.artifacts.graph;
        for artifact in graph.values() {
            match artifact {
                Artifact::Pattern(pattern) => copies
                    .entry(pattern.source_id.into())
                    .or_default()
                    .extend(pattern.copy_ids.iter().map(Uuid::from)),
                Artifact::Sweep(sweep) => {
                    if let Some(source) = sweep.source_sweep_id {
                        let children = copies.entry(source.into()).or_default();
                        children.push(sweep.id.into());
                        children.extend(sweep.path_id.map(Uuid::from));
                    }
                }
                _ => {}
            }
        }
        for (id, module) in &state.global.module_infos {
            let ModulePath::Local { value: path, .. } = &module.path else {
                continue;
            };
            let mut ids = returned.shift_remove(id).unwrap_or_default();
            match &module.repr {
                ModuleRepr::Kcl(_, Some(outcome)) => {
                    if let Some(last) = &outcome.last_expr {
                        collect_ids(last, &mut ids);
                    }
                    for name in &outcome.exports {
                        if let Ok(value) =
                            state
                                .stack()
                                .memory
                                .get_from_owned(name, outcome.environment, SourceRange::default(), 0)
                        {
                            collect_ids(&value, &mut ids);
                        }
                    }
                }
                ModuleRepr::Foreign(_, Some((Some(value), _))) => collect_ids(value, &mut ids),
                _ => continue,
            }
            // A pattern can itself be patterned. Expand only copies reachable from this module.
            let mut index = 0;
            while let Some(id) = ids.get_index(index) {
                if let Some(children) = copies.get(id) {
                    ids.extend(children);
                }
                index += 1;
            }
            result.insert(path.clone(), ids);
        }
        let outcome = state
            .into_exec_outcome(main, &self)
            .await
            .map_err(KclErrorWithOutputs::no_outputs)?;
        Ok((outcome, result))
    }
}
