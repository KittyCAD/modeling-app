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
use super::memory::MODULE_PREFIX;
use crate::SourceRange;
use crate::errors::KclError;
use crate::errors::KclErrorDetails;
use crate::modules::ModuleItems;
use crate::modules::ModulePath;
use crate::parsing::ast::types::CallExpressionKw;
use crate::parsing::ast::types::Node;
use crate::parsing::sketch_reserved_names::SKETCH_BLOCK_RESERVED_WORDS;

/// The scope, binding rules, and execution restrictions of a block.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum BlockLanguage {
    Sketch,
    Assembly,
}

impl std::fmt::Display for BlockLanguage {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Sketch => f.write_str("sketch"),
            Self::Assembly => f.write_str("assembly"),
        }
    }
}

impl BlockLanguage {
    fn indefinite_article(self) -> &'static str {
        match self {
            Self::Sketch => "a",
            Self::Assembly => "an",
        }
    }

    fn module_name(self) -> &'static str {
        match self {
            Self::Sketch => "solver",
            Self::Assembly => "assembly::lang",
        }
    }

    pub fn module_path(self) -> ModulePath {
        ModulePath::Std {
            value: self.module_name().to_owned(),
        }
    }

    pub fn for_module(path: &ModulePath) -> Option<Self> {
        let ModulePath::Std { value } = path else { return None };
        [Self::Sketch, Self::Assembly]
            .into_iter()
            .find(|language| language.module_name() == value)
    }

    pub fn validate_explicit_import(self, exec_state: &ExecState, range: SourceRange) -> Result<(), KclError> {
        if self == Self::Sketch && exec_state.mod_local.sketch_block.is_some() {
            return Ok(());
        }
        Err(KclError::new_semantic(KclErrorDetails::new(
            format!(
                "The `{}` module is only available inside {self} blocks.",
                self.module_path()
            ),
            vec![range],
        )))
    }

    pub fn validate_nesting(self, exec_state: &ExecState, range: SourceRange) -> Result<(), KclError> {
        let nested = match self {
            Self::Sketch => exec_state.mod_local.sketch_block.is_some(),
            Self::Assembly => exec_state.in_assembly(),
        };
        if nested {
            return Err(KclError::new_semantic(KclErrorDetails::new(
                format!(
                    "Cannot execute {} {self} block from within another {self} block",
                    self.indefinite_article()
                ),
                vec![range],
            )));
        }
        Ok(())
    }

    pub fn validate_bindings(self, call: &Node<CallExpressionKw>, exec_state: &mut ExecState) -> Result<(), KclError> {
        use crate::walk::Node as AstNode;
        use crate::walk::Visitable;
        let Some(block) = &call.block else { return Ok(()) };
        let mut pending: Vec<_> = block
            .items
            .iter()
            .rev()
            .map(|item| (AstNode::from(item), true))
            .collect();
        while let Some((node, check_bindings)) = pending.pop() {
            let binding = match node {
                AstNode::Block(_) => continue,
                AstNode::SketchVar(n) if self == Self::Sketch && n.initial.is_none() => {
                    exec_state.warn_experimental("sketch var without initial value", n.as_source_range())?;
                    None
                }
                _ if !check_bindings => None,
                AstNode::ImportStatement(import) => {
                    use crate::parsing::ast::types::ImportSelector;
                    match &import.selector {
                        ImportSelector::None { alias: Some(alias) } => {
                            self.validate_binding(&alias.name, alias.as_source_range())?
                        }
                        ImportSelector::List { items } => {
                            for item in items {
                                let id = item.alias.as_ref().unwrap_or(&item.name);
                                self.validate_binding(&id.name, id.as_source_range())?;
                            }
                        }
                        _ => {}
                    }
                    None
                }
                AstNode::VariableDeclarator(n) => Some((&n.id.name, n.id.as_source_range())),
                AstNode::FunctionExpression(n) => n.name.as_ref().map(|id| (&id.name, id.as_source_range())),
                AstNode::TypeDeclaration(n) => Some((&n.name.name, n.name.as_source_range())),
                AstNode::TagDeclarator(n) => Some((&n.name, n.as_source_range())),
                AstNode::LabelledExpression(n) => Some((&n.label.name, n.label.as_source_range())),
                _ => None,
            };
            if let Some((name, range)) = binding {
                self.validate_binding(name, range)?;
            }
            let check_child_bindings = check_bindings && !matches!(node, AstNode::FunctionExpression(_));
            pending.extend(
                node.children()
                    .into_iter()
                    .rev()
                    .map(|child| (child, check_child_bindings)),
            );
        }
        Ok(())
    }

    fn validate_binding(self, name: &str, range: SourceRange) -> Result<(), KclError> {
        let reserved_by_language = match self {
            Self::Sketch => SKETCH_BLOCK_RESERVED_WORDS.contains(name),
            Self::Assembly => matches!(name, "id" | "meta"),
        };
        if name.starts_with("__") || reserved_by_language {
            return Err(KclError::new_semantic(KclErrorDetails::new(
                format!(
                    "`{name}` is a reserved name and cannot be defined in {} {self}.",
                    self.indefinite_article()
                ),
                vec![range],
            )));
        }
        Ok(())
    }

    pub fn engine_error(self, range: SourceRange) -> KclError {
        KclError::new_invalid_expression(KclErrorDetails::new(
            format!(
                "Modeling commands communicating with the engine cannot be used inside {} {self} block",
                self.indefinite_article()
            ),
            vec![range],
        ))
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
        let module_id = ctx
            .open_std_module(&self.module_path(), exec_state, source_range)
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
            if prefer_lexical
                && (exec_state.stack().has_lexical_binding(&name)?
                    || exec_state
                        .stack()
                        .has_lexical_binding(&format!("{MODULE_PREFIX}{name}"))?)
            {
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
