//! Scope and engine restrictions for a single execution of a code block.
//!
//! The consumer chooses a [`BlockLanguage`]. Sketches open `std::solver` and
//! assemblies open `std::assembly::lang`. Both forbid engine communication
//! while the body runs. [`BlockScope::finish`] restores the outer restrictions
//! before the consumer finalizes the result.
//!
//! Each execution creates a fresh environment for module aliases and a
//! child environment for body locals. In KCL 4 and later, lookup checks
//! locals, captured lexical bindings, module exports, then the prelude.
//! For example, a captured `line` prevents the scope from installing an
//! alias for `std::solver::line`. In KCL 1 through 3 the solver alias wins.

use indexmap::IndexMap;

use super::EnvironmentRef;
use super::ExecState;
use super::ExecutorContext;
use super::KclValue;
use super::KclVersion;
use crate::SourceRange;
use crate::errors::KclError;
use crate::errors::KclErrorDetails;
use crate::modules::ModuleItems;
use crate::modules::ModulePath;
use crate::modules::ModulePathExt as _;
use crate::parsing::ast::types::ImportPath;
use crate::parsing::sketch_reserved_names::SKETCH_BLOCK_RESERVED_WORDS;

/// The module to open and the diagnostic for engine use inside the block.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum BlockLanguage {
    Sketch,
    Assembly,
}

impl BlockLanguage {
    fn module(self) -> &'static [&'static str] {
        match self {
            Self::Sketch => &["std", "solver"],
            Self::Assembly => &["std", "assembly", "lang"],
        }
    }

    pub fn validate_binding(self, name: &str, range: SourceRange) -> Result<(), KclError> {
        let (owner, reserved_by_language) = match self {
            Self::Sketch => ("a sketch", SKETCH_BLOCK_RESERVED_WORDS.contains(name)),
            Self::Assembly => ("an assembly", matches!(name, "id" | "meta")),
        };
        if name.starts_with("__") || reserved_by_language {
            return Err(KclError::new_semantic(KclErrorDetails::new(
                format!("`{name}` is a reserved name and cannot be defined in {owner}."),
                vec![range],
            )));
        }
        Ok(())
    }

    pub fn engine_restriction(self) -> &'static str {
        match self {
            Self::Sketch => "Modeling commands communicating with the engine cannot be used inside a sketch block",
            Self::Assembly => "Modeling commands communicating with the engine cannot be used inside an assembly block",
        }
    }
}

/// Held by the machine until the body completes or unwinds. Each successful
/// [`Self::enter`] must be paired with [`Self::finish`] or [`Self::restore`].
#[derive(Debug)]
pub(super) struct BlockScope {
    previous_pipe_value: Option<KclValue>,
}

impl BlockScope {
    pub async fn enter(
        language: BlockLanguage,
        parent: EnvironmentRef,
        source_range: SourceRange,
        exec_state: &mut ExecState,
        ctx: &ExecutorContext,
    ) -> Result<Self, KclError> {
        // Put aliases between the captured environment and the body's locals.
        // Only the innermost environment contributes bindings to the result.
        exec_state.mut_stack().push_new_env_for_call(parent)?;
        exec_state.mod_local.active_blocks.push(language);
        if let Err(err) = language
            .open_module_and_push_locals(exec_state, ctx, source_range)
            .await
        {
            exec_state.mod_local.active_blocks.pop();
            let _ = exec_state.mut_stack().pop_env();
            return Err(err);
        }
        // A captured block cannot use a pipeline argument from its caller.
        let previous_pipe_value = if exec_state.entry_point_version_at_least(KclVersion::V4Preview) {
            exec_state.mod_local.pipe_value.take()
        } else {
            None
        };
        Ok(Self { previous_pipe_value })
    }

    /// Collect only the body's direct bindings. Restore the scope even if
    /// reading the locals fails.
    pub fn finish(self, exec_state: &mut ExecState) -> Result<IndexMap<String, KclValue>, KclError> {
        let locals = exec_state.stack().find_all_in_current_env();
        let restored = self.restore(exec_state);
        let locals = locals?;
        restored?;
        Ok(locals.into_iter().collect())
    }

    /// Leave the scope without collecting bindings, including during unwind.
    pub fn restore(self, exec_state: &mut ExecState) -> Result<(), KclError> {
        if exec_state.entry_point_version_at_least(KclVersion::V4Preview) {
            exec_state.mod_local.pipe_value = self.previous_pipe_value;
        }
        exec_state.mod_local.active_blocks.pop();
        let locals = exec_state.mut_stack().pop_env();
        let aliases = exec_state.mut_stack().pop_env();
        locals.and(aliases).map(|_| ())
    }
}

impl BlockLanguage {
    async fn open_module_and_push_locals(
        &self,
        exec_state: &mut ExecState,
        ctx: &ExecutorContext,
        source_range: SourceRange,
    ) -> Result<(), KclError> {
        let path: Vec<_> = self.module().iter().map(|part| (*part).to_owned()).collect();
        let resolved_path = ModulePath::from_std_import_path(&path)?;
        let module_id = ctx
            .open_module(&ImportPath::Std { path }, &[], &resolved_path, exec_state, source_range)
            .await?;
        let ModuleItems {
            environment: env_ref,
            exports,
            ..
        } = ctx.exec_module_for_items(module_id, exec_state, source_range).await?;

        // In KCL 4, lexical parents win over exports, but the prelude does not.
        // Earlier sketches always let the solver shadow parent bindings.
        let prefer_lexical = exec_state.entry_point_version_at_least(KclVersion::V4Preview);
        for name in exports {
            if prefer_lexical && exec_state.stack().has_lexical_binding(&name)? {
                continue;
            }
            let value = exec_state
                .stack()
                .memory
                .get_from_owned(&name, env_ref, source_range, 0)?;
            exec_state.mut_stack().add(name, value, source_range)?;
        }
        let parent = exec_state.mut_stack().snapshot()?;
        exec_state.mut_stack().push_new_env_for_call(parent)
    }
}
