//! Identify direct builtin sketch calls for editing without following function values.

use super::ast::types::ImportPath;
use super::ast::types::ImportSelector;
use super::ast::types::Node;
use super::ast::types::Program;
use super::ast::types::StaticBlockContext;
use crate::walk::NodeMut;
use crate::walk::traverse::TraversalReturn;
use crate::walk::traverse::Visitor;
use crate::walk::traverse::dfs_mut;

#[derive(Clone, Copy, Default)]
struct Scope {
    sketch_function: bool,
    sketch_module: bool,
    prelude_module: bool,
}

struct SketchCalls {
    scope: Scope,
    parents: Vec<Scope>,
}

pub(super) fn classify(program: &mut Node<Program>) {
    let mut visitor = SketchCalls {
        scope: Scope {
            sketch_function: !program.inner_attrs.iter().any(|attr| attr.name() == Some("no_std")),
            ..Scope::default()
        },
        parents: vec![],
    };
    let _ = dfs_mut(program, &mut visitor);
}

impl Visitor for SketchCalls {
    type Break = ();
    type Continue = ();

    fn visit(&mut self, node: NodeMut) -> TraversalReturn<(), ()> {
        match node {
            NodeMut::Block(_) | NodeMut::Program(_) => self.parents.push(self.scope),
            NodeMut::FunctionExpression(f) => {
                self.parents.push(self.scope);
                if f.name.as_ref().is_some_and(|name| name.name == "sketch")
                    || f.params.iter().any(|param| param.identifier.name == "sketch")
                {
                    self.scope.sketch_function = false;
                }
            }
            NodeMut::CallExpressionKw(call) if call.block.is_some() => {
                let direct = !call.callee.abs_path
                    && call.callee.name.name == "sketch"
                    && match &call.callee.path[..] {
                        [] => self.scope.sketch_function,
                        [module] => match module.name.as_str() {
                            "sketch" => self.scope.sketch_module,
                            "prelude" => self.scope.prelude_module,
                            _ => false,
                        },
                        _ => false,
                    };
                // Omit the override when the spelling already identifies the
                // call correctly, including for ASTs produced by older clients.
                let by_name = call.has_sketch_callee();
                if let Some(block) = &mut call.block {
                    block.static_context = match (by_name, direct) {
                        (false, true) => StaticBlockContext::Sketch,
                        (true, false) => StaticBlockContext::General,
                        _ => StaticBlockContext::ByCalleeName,
                    };
                }
            }
            _ => {}
        }
        TraversalReturn::new_continue(())
    }

    fn finish(&mut self, node: NodeMut) {
        match node {
            NodeMut::Block(_) | NodeMut::Program(_) | NodeMut::FunctionExpression(_) => {
                if let Some(parent) = self.parents.pop() {
                    self.scope = parent;
                }
            }
            NodeMut::VariableDeclaration(decl) if decl.declaration.id.name == "sketch" => {
                self.scope.sketch_function = false;
            }
            NodeMut::ImportStatement(import) => {
                let std_module = match &import.path {
                    ImportPath::Std { path } if path.len() == 2 => path.last().map(String::as_str),
                    _ => None,
                };
                let builtin = matches!(std_module, Some("sketch" | "prelude"));
                match &import.selector {
                    ImportSelector::List { items } => {
                        for item in items {
                            if item.alias.as_ref().unwrap_or(&item.name).name == "sketch" {
                                self.scope.sketch_function = builtin && item.alias.is_none();
                            }
                        }
                    }
                    ImportSelector::None { alias } => match import.module_name().as_deref() {
                        Some("sketch") => self.scope.sketch_module = std_module == Some("sketch") && alias.is_none(),
                        Some("prelude") => self.scope.prelude_module = std_module == Some("prelude") && alias.is_none(),
                        _ => {}
                    },
                    ImportSelector::Glob(_) if builtin => self.scope.sketch_function = true,
                    // TODO: Check whether a user module exports `sketch`. Until
                    // its exports are available here, assume a glob import
                    // preserves the current binding.
                    ImportSelector::Glob(_) => {}
                }
            }
            _ => {}
        }
    }
}
