//! Disk representation of retained arena memory, parameterized by the value codec.

use serde::Deserialize;
use serde::Serialize;

use super::*;

const VERSION: u32 = 3;

#[derive(Clone, Copy, Serialize, Deserialize)]
#[serde(into = "(u64, u64)", try_from = "(u64, u64)")]
pub(in crate::execution) struct CheckpointEnvironmentRef(pub EnvironmentRef);

impl From<CheckpointEnvironmentRef> for (u64, u64) {
    fn from(value: CheckpointEnvironmentRef) -> Self {
        // The dummy index and current epoch use a machine-sized sentinel.
        let encode = |value: usize| if value == usize::MAX { u64::MAX } else { value as u64 };
        (encode(value.0.index()), encode(value.0.epoch()))
    }
}

impl TryFrom<(u64, u64)> for CheckpointEnvironmentRef {
    type Error = std::num::TryFromIntError;

    fn try_from((index, epoch): (u64, u64)) -> Result<Self, Self::Error> {
        let decode = |value| {
            if value == u64::MAX {
                Ok(usize::MAX)
            } else {
                usize::try_from(value)
            }
        };
        Ok(Self(EnvironmentRef(decode(index)?, decode(epoch)?)))
    }
}

#[derive(Serialize, Deserialize)]
pub(crate) struct ArenaCheckpoint<Value> {
    version: u32,
    prelude: Option<CheckpointEnvironmentRef>,
    epoch: usize,
    current_env: CheckpointEnvironmentRef,
    call_stack: Vec<CheckpointEnvironmentRef>,
    environments: Vec<CheckpointEnvironment<Value>>,
}

#[derive(Serialize, Deserialize)]
struct CheckpointEnvironment<Value> {
    parent: Option<CheckpointEnvironmentRef>,
    might_be_refed: bool,
    pin_parent_on_pop: bool,
    owned: bool,
    bindings: IndexMap<String, (usize, Value)>,
}

impl<Value> ArenaCheckpoint<Value> {
    /// Capture a completed evaluation. Values use a separate reversible codec
    /// so arena ownership and indices do not depend on its wire format.
    pub(crate) fn capture(
        stack: &Stack,
        mut encode: impl FnMut(&KclValue) -> Result<Value, KclError>,
    ) -> Result<Self, KclError> {
        let op = "checkpointing the memory arena";
        let memory = &stack.memory;
        let table = memory.read_env_table(op)?;
        let mut environments = Vec::with_capacity(table.len());
        for (index, cell) in table.iter().enumerate() {
            let env = memory.read_env(cell, index, op)?;
            if env.owner != 0 && env.owner != stack.id {
                return Err(arena_invariant_failed(
                    op,
                    format!("environment {index} is still active"),
                ));
            }
            let bindings = env
                .bindings
                .iter()
                .map(|(name, (epoch, value))| Ok((name.clone(), (*epoch, encode(value)?))))
                .collect::<Result<_, KclError>>()?;
            environments.push(CheckpointEnvironment {
                parent: env.parent.map(CheckpointEnvironmentRef),
                might_be_refed: env.might_be_refed,
                pin_parent_on_pop: env.parent_pin == ParentPin::OnPopIfRefed,
                owned: env.owner == stack.id,
                bindings,
            });
        }
        Ok(Self {
            version: VERSION,
            prelude: memory.std.get().copied().map(CheckpointEnvironmentRef),
            epoch: memory.epoch.load(Ordering::Relaxed),
            current_env: CheckpointEnvironmentRef(stack.current_env),
            call_stack: stack.call_stack.iter().copied().map(CheckpointEnvironmentRef).collect(),
            environments,
        })
    }

    pub(in crate::execution) fn map_values<Out>(
        self,
        mut map: impl FnMut(Value) -> Result<Out, KclError>,
    ) -> Result<ArenaCheckpoint<Out>, KclError> {
        let environments = self
            .environments
            .into_iter()
            .map(|environment| {
                let bindings = environment
                    .bindings
                    .into_iter()
                    .map(|(name, (epoch, value))| Ok((name, (epoch, map(value)?))))
                    .collect::<Result<_, KclError>>()?;
                Ok(CheckpointEnvironment {
                    parent: environment.parent,
                    might_be_refed: environment.might_be_refed,
                    pin_parent_on_pop: environment.pin_parent_on_pop,
                    owned: environment.owned,
                    bindings,
                })
            })
            .collect::<Result<_, KclError>>()?;
        Ok(ArenaCheckpoint {
            version: self.version,
            prelude: self.prelude,
            epoch: self.epoch,
            current_env: self.current_env,
            call_stack: self.call_stack,
            environments,
        })
    }

    /// Allocate new locks and memory while preserving environment indices and epochs.
    pub(crate) fn restore(
        self,
        mut decode: impl FnMut(Value) -> Result<KclValue, KclError>,
    ) -> Result<Stack, KclError> {
        let op = "restoring the memory arena";
        if self.version != VERSION || self.epoch == 0 || self.epoch == usize::MAX {
            return Err(arena_invariant_failed(op, "unsupported arena checkpoint"));
        }
        let validate_ref = |reference: EnvironmentRef, limit| {
            if !reference.is_regular()
                || reference.index() >= limit
                || (reference.epoch() != usize::MAX && reference.epoch() > self.epoch)
            {
                return Err(arena_invariant_failed(
                    op,
                    format!("invalid environment reference {reference:?}"),
                ));
            }
            Ok(())
        };
        if let Some(prelude) = self.prelude {
            validate_ref(prelude.0, self.environments.len())?;
        }
        let mut active = vec![false; self.environments.len()];
        for CheckpointEnvironmentRef(reference) in self.call_stack.iter().copied().chain([self.current_env]) {
            if reference == EnvironmentRef::dummy() {
                continue;
            }
            validate_ref(reference, active.len())?;
            if std::mem::replace(&mut active[reference.index()], true) {
                return Err(arena_invariant_failed(op, "duplicate active environment"));
            }
        }
        let owner = 1;
        let mut environments = Vec::with_capacity(self.environments.len());
        for (index, env) in self.environments.into_iter().enumerate() {
            if let Some(parent) = env.parent {
                validate_ref(parent.0, index)?;
            }
            if env.owned != active[index] {
                return Err(arena_invariant_failed(
                    op,
                    format!("inconsistent owner of environment {index}"),
                ));
            }
            let bindings = env
                .bindings
                .into_iter()
                .map(|(name, (epoch, value))| {
                    if epoch > self.epoch {
                        return Err(arena_invariant_failed(op, format!("future binding epoch {epoch}")));
                    }
                    Ok((name, (epoch, decode(value)?)))
                })
                .collect::<Result<_, KclError>>()?;
            environments.push(Arc::new(RwLock::new(Environment {
                bindings,
                parent: env.parent.map(|reference| reference.0),
                might_be_refed: env.might_be_refed,
                parent_pin: if env.pin_parent_on_pop {
                    ParentPin::OnPopIfRefed
                } else {
                    ParentPin::None
                },
                owner: if env.owned { owner } else { 0 },
            })));
        }
        Ok(Stack {
            memory: Arc::new(ProgramMemory {
                std: once_lock_copy(self.prelude.map(|reference| reference.0)),
                stats: MemoryStats::default(),
                next_stack_id: AtomicUsize::new(owner + 1),
                epoch: AtomicUsize::new(self.epoch),
                environments: RwLock::new(environments),
            }),
            id: owner,
            current_env: self.current_env.0,
            call_stack: self.call_stack.into_iter().map(|reference| reference.0).collect(),
        })
    }
}

impl<Value> ArenaCheckpoint<Value> {
    /// Keep original indices and epochs so function closures and module outcomes
    /// still refer to the same environments after restoring the checkpoint.
    pub(in crate::execution) fn retain_reachable(
        &mut self,
        mut pending: Vec<EnvironmentRef>,
        collect_environments: impl Fn(&Value, &mut Vec<EnvironmentRef>),
    ) -> Result<(), KclError> {
        pending.extend(self.call_stack.iter().map(|reference| reference.0));
        pending.push(self.current_env.0);
        pending.extend(self.prelude.map(|reference| reference.0));
        let mut reachable = vec![false; self.environments.len()];
        while let Some(reference) = pending.pop() {
            if reference.skip_env() {
                continue;
            }
            let index = reference.index();
            let Some(environment) = self.environments.get(index) else {
                return Err(arena_invariant_failed(
                    "compacting the checkpoint",
                    "invalid environment index",
                ));
            };
            if std::mem::replace(&mut reachable[index], true) {
                continue;
            }
            pending.extend(environment.parent.map(|reference| reference.0));
            for (_, value) in environment.bindings.values() {
                collect_environments(value, &mut pending);
            }
        }
        for (environment, used) in self.environments.iter_mut().zip(&reachable) {
            if !used {
                environment.bindings.clear();
                environment.parent = None;
                environment.might_be_refed = false;
                environment.pin_parent_on_pop = false;
            }
        }
        self.environments
            .truncate(reachable.iter().rposition(|used| *used).map_or(0, |index| index + 1));
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::execution::Metadata;
    use crate::execution::Plane;
    use crate::execution::PlaneInfo;
    use crate::execution::PlaneKind;
    use crate::execution::annotations::FnAttrs;
    use crate::execution::kcl_value::FunctionBody;
    use crate::execution::kcl_value::FunctionSource;
    use crate::execution::types::NumericType;
    use crate::execution::types::UnitType;
    use crate::parsing::ast::types::FunctionExpression;

    #[test]
    fn disk_round_trip_preserves_module_scope_and_binding() {
        let mut source = ProgramMemory::new().new_stack();
        let range = SourceRange::default();
        source.push_new_root_env(false).unwrap();
        let height = number(10.0);
        source.add("height".into(), height.clone(), range).unwrap();
        let plane_id = uuid::Uuid::new_v4();
        let plane = KclValue::Plane {
            value: Box::new(Plane {
                id: plane_id,
                artifact_id: plane_id.into(),
                object_id: Some(kcl_api::ObjectId(7)),
                kind: PlaneKind::XY,
                info: PlaneInfo::try_from(crate::std::sketch::PlaneData::XY).unwrap(),
                meta: vec![Metadata { source_range: range }],
            }),
        };
        source.add("plane".into(), plane.clone(), range).unwrap();
        let (function, props) = crate::std::std_fn("solver", "line").unwrap();
        source
            .add(
                "line".into(),
                KclValue::Function {
                    value: Box::new(FunctionSource::rust(
                        function,
                        FunctionExpression::dummy(),
                        props,
                        FnAttrs::default(),
                    )),
                    meta: vec![Metadata { source_range: range }],
                },
                range,
            )
            .unwrap();
        let module = source.snapshot().unwrap();
        source.add("later".into(), number(20.0), range).unwrap();
        source.push_new_env_for_call(module).unwrap();

        let checkpoint = ArenaCheckpoint::capture(&source, |value| Ok(value.clone())).unwrap();
        let file = tempfile::NamedTempFile::new().unwrap();
        serde_json::to_writer(file.as_file(), &checkpoint).unwrap();
        drop(checkpoint);
        drop(source);

        let checkpoint: ArenaCheckpoint<KclValue> = serde_json::from_reader(file.reopen().unwrap()).unwrap();
        let restored = checkpoint.restore(Ok).unwrap();
        restored.get("later", range).unwrap_err();
        assert_eq!(restored.get("height", range).unwrap(), height);
        assert_eq!(restored.get("plane", range).unwrap(), plane);
        let KclValue::Function { value, meta } = restored.get("line", range).unwrap() else {
            panic!("expected restored solver builtin");
        };
        assert!(matches!(value.body, FunctionBody::Rust(_)));
        assert_eq!(value.std_props.unwrap().name, "std::solver::line");
        assert_eq!(meta, vec![Metadata { source_range: range }]);
    }

    fn number(value: f64) -> KclValue {
        KclValue::Number {
            value,
            ty: NumericType::Known(UnitType::Length(kcl_api::UnitLength::Millimeters)),
            meta: vec![Metadata {
                source_range: SourceRange::default(),
            }],
        }
    }
}
