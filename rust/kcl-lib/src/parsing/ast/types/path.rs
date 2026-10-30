pub use kcl_api::NodePath;
pub use kcl_api::Step;

use super::BinaryPart;
use super::BodyItem;
use super::BoxNode;
use super::CallExpressionKw;
use super::Expr;
use super::FunctionExpression;
use crate::SourceRange;
use crate::execution::ProgramLookup;
use crate::parsing::ast::types::Node;
use crate::parsing::ast::types::Program;

/// Both formats use indexed `CallKwArg` steps for labeled argument values in
/// ordinary calls. For sketch argument values, the current format uses
/// `CallKwArg` and the legacy format uses the unindexed `SketchBlockArgs`.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub(crate) enum NodePathFormat {
    #[default]
    Current,
    /// Match the path targets and wire tags of the [0.2.199 sketch AST].
    ///
    /// [0.2.199 sketch AST]: https://github.com/KittyCAD/modeling-app/blob/8002797e38dfb30f8f96f03b9e6503525b2bbf74/rust/kcl-lib/src/parsing/ast/types/path.rs#L318-L335
    LegacySketch,
}

pub trait NodePathExt: Sized {
    fn placeholder() -> Self;
    fn fill_placeholder(&mut self, programs: &ProgramLookup, cached_body_items: usize, range: SourceRange);
    fn from_range(
        programs: &crate::execution::ProgramLookup,
        cached_body_items: usize,
        range: SourceRange,
    ) -> Option<Self>;
    fn from_body(body: &[BodyItem], cached_body_items: usize, range: SourceRange, path: NodePath) -> Option<NodePath>;
    fn from_body_item(body_item: &BodyItem, range: SourceRange, path: NodePath) -> Option<NodePath>;
    fn from_expr(expr: &Expr, range: SourceRange, path: NodePath) -> Option<NodePath>;
    fn is_empty(&self) -> bool;
    fn push(&mut self, step: Step);
}

impl NodePathExt for NodePath {
    /// Placeholder for when the AST isn't available to create a real path.  It
    /// will be filled in later.
    fn placeholder() -> Self {
        Self::default()
    }

    fn fill_placeholder(&mut self, programs: &ProgramLookup, cached_body_items: usize, range: SourceRange) {
        if !self.is_empty() {
            return;
        }
        *self = Self::from_range(programs, cached_body_items, range).unwrap_or_default();
    }

    /// Given a program and a [`SourceRange`], return the path to the node that
    /// contains the range.
    fn from_range(
        programs: &crate::execution::ProgramLookup,
        cached_body_items: usize,
        range: SourceRange,
    ) -> Option<Self> {
        let program = programs.program_for_module(range.module_id())?;
        programs
            .node_path_format
            .lookup_body(&program.body, cached_body_items, range, NodePath::default())
    }

    fn from_body(body: &[BodyItem], cached_body_items: usize, range: SourceRange, path: NodePath) -> Option<NodePath> {
        NodePathFormat::Current.lookup_body(body, cached_body_items, range, path)
    }

    fn from_body_item(body_item: &BodyItem, range: SourceRange, path: NodePath) -> Option<NodePath> {
        NodePathFormat::Current.lookup_body_item(body_item, range, path)
    }

    fn from_expr(expr: &Expr, range: SourceRange, path: NodePath) -> Option<NodePath> {
        NodePathFormat::Current.lookup_expr(expr, range, path)
    }

    fn is_empty(&self) -> bool {
        self.steps.is_empty()
    }

    fn push(&mut self, step: Step) {
        self.steps.push(step);
    }
}

impl NodePathFormat {
    fn lookup_body(
        self,
        body: &[BodyItem],
        cached_body_items: usize,
        range: SourceRange,
        mut path: NodePath,
    ) -> Option<NodePath> {
        for (i, item) in body.iter().enumerate() {
            if item.contains_range(&range) {
                path.push(Step::ProgramBodyItem {
                    index: cached_body_items + i,
                });
                return self.lookup_body_item(item, range, path);
            }
        }

        None
    }

    fn lookup_body_item(self, body_item: &BodyItem, range: SourceRange, mut path: NodePath) -> Option<NodePath> {
        match body_item {
            BodyItem::ImportStatement(node) => match &node.selector {
                super::ImportSelector::List { items } => {
                    for (i, item) in items.iter().enumerate() {
                        if item.contains_range(&range) {
                            path.push(Step::ImportStatementItem { index: i });
                            if item.name.contains_range(&range) {
                                path.push(Step::ImportStatementItemName);
                                return Some(path);
                            }
                            if let Some(alias) = &item.alias
                                && alias.contains_range(&range)
                            {
                                path.push(Step::ImportStatementItemAlias);
                                return Some(path);
                            }
                            return Some(path);
                        }
                    }
                }
                super::ImportSelector::Glob(_) => {
                    // TODO: Handle glob imports.
                }
                super::ImportSelector::None { .. } => {
                    // TODO: Handle whole-module imports.
                }
            },
            BodyItem::ExpressionStatement(node) => {
                path.push(Step::ExpressionStatementExpr);
                return self.lookup_expr(&node.expression, range, path);
            }
            BodyItem::VariableDeclaration(node) => {
                if node.declaration.contains_range(&range) {
                    path.push(Step::VariableDeclarationDeclaration);
                    if node.declaration.init.contains_range(&range) {
                        path.push(Step::VariableDeclarationInit);
                        return self.lookup_expr(&node.declaration.init, range, path);
                    }
                }
            }
            // Nothing to descend into: `Step` has no variant that could name a
            // position inside a type declaration, so the statement's own path is
            // the finest answer available, and nothing asks for more -- a type
            // declaration emits no operation. Pinned by
            // `type_declaration_resolves_to_the_statement`, together with its
            // TypeScript counterpart in `getNodePathFromSourceRange.spec.ts`.
            BodyItem::TypeDeclaration(_) => {}
            BodyItem::ReturnStatement(node) => {
                if node.argument.contains_range(&range) {
                    path.push(Step::ReturnStatementArg);
                    return self.lookup_expr(&node.argument, range, path);
                }
            }
        }

        Some(path)
    }

    fn lookup_expr(self, expr: &Expr, range: SourceRange, mut path: NodePath) -> Option<NodePath> {
        match expr {
            Expr::Literal(node) => {
                if node.contains_range(&range) {
                    return Some(path);
                }
            }
            Expr::Name(node) => {
                if node.contains_range(&range) {
                    return Some(path);
                }
            }
            Expr::TagDeclarator(node) => {
                if node.contains_range(&range) {
                    return Some(path);
                }
            }
            Expr::BinaryExpression(node) => {
                let left = Expr::from(&node.left);
                if left.contains_range(&range) {
                    path.push(Step::BinaryLeft);
                    return self.lookup_expr(&left, range, path);
                }
                let right = Expr::from(&node.right);
                if right.contains_range(&range) {
                    path.push(Step::BinaryRight);
                    return self.lookup_expr(&right, range, path);
                }
            }
            Expr::FunctionExpression(node) => {
                if let Some(name) = &node.name
                    && name.contains_range(&range)
                {
                    path.push(Step::FunctionExpressionName);
                    return Some(path);
                }
                for (i, param) in node.params.iter().enumerate() {
                    // TODO: Check the type annotation and default value.
                    if param.contains_range(&range) {
                        path.push(Step::FunctionExpressionParam { index: i });
                        return Some(path);
                    }
                }
                if node.body.contains_range(&range) {
                    path.push(Step::FunctionExpressionBody);
                    for (i, item) in node.body.body.iter().enumerate() {
                        if item.contains_range(&range) {
                            path.push(Step::FunctionExpressionBodyItem { index: i });
                            return self.lookup_body_item(item, range, path);
                        }
                    }
                }
            }
            Expr::CallExpressionKw(node) => {
                if self == Self::LegacySketch
                    && let Some(block) = node.sketch_block()
                {
                    // The old AST treated the `sketch` keyword as part of the
                    // sketch node, so its range resolves to the sketch's path.
                    // Looking up a range within an argument label or value ends
                    // at `SketchBlockArgs`, even inside a nested call.
                    if node.iter_arguments().any(|(label, arg)| {
                        label.is_some_and(|label| label.contains_range(&range)) || arg.contains_range(&range)
                    }) {
                        path.push(Step::SketchBlockArgs);
                    } else if block.contains_range(&range) {
                        path.push(Step::SketchBlockBody);
                        for (index, item) in block.items.iter().enumerate() {
                            if item.contains_range(&range) {
                                path.push(Step::SketchBlockBodyItem { index });
                                return self.lookup_body_item(item, range, path);
                            }
                        }
                    }
                    return Some(path);
                }
                if node.callee.contains_range(&range) {
                    path.push(Step::CallKwCallee);
                    return Some(path);
                }
                if let Some(unlabeled) = &node.unlabeled
                    && unlabeled.contains_range(&range)
                {
                    path.push(Step::CallKwUnlabeledArg);
                    return self.lookup_expr(unlabeled, range, path);
                }
                for (i, arg) in node.arguments.iter().enumerate() {
                    if arg.arg.contains_range(&range) {
                        path.push(Step::CallKwArg { index: i });
                        return self.lookup_expr(&arg.arg, range, path);
                    }
                    if node.sketch_block().is_some()
                        && arg.label.as_ref().is_some_and(|label| label.contains_range(&range))
                    {
                        path.push(Step::CallKwArgs);
                        return Some(path);
                    }
                }
                if let Some(block) = &node.block
                    && block.contains_range(&range)
                {
                    path.push(Step::CallKwBlock);
                    for (i, item) in block.items.iter().enumerate() {
                        if item.contains_range(&range) {
                            path.push(Step::BlockItem { index: i });
                            return self.lookup_body_item(item, range, path);
                        }
                    }
                    return Some(path);
                }
            }
            Expr::PipeExpression(node) => {
                for (i, expr) in node.body.iter().enumerate() {
                    if expr.contains_range(&range) {
                        path.push(Step::PipeBodyItem { index: i });
                        return self.lookup_expr(expr, range, path);
                    }
                }
            }
            Expr::PipeSubstitution(_) => {}
            Expr::ArrayExpression(node) => {
                for (i, element) in node.elements.iter().enumerate() {
                    if element.contains_range(&range) {
                        path.push(Step::ArrayElement { index: i });
                        return self.lookup_expr(element, range, path);
                    }
                }
            }
            Expr::ArrayRangeExpression(node) => {
                if node.start_element.contains_range(&range) {
                    path.push(Step::ArrayRangeStart);
                    return self.lookup_expr(&node.start_element, range, path);
                }
                if node.end_element.contains_range(&range) {
                    path.push(Step::ArrayRangeEnd);
                    return self.lookup_expr(&node.end_element, range, path);
                }
            }
            Expr::ObjectExpression(node) => {
                for (i, property) in node.properties.iter().enumerate() {
                    if property.contains_range(&range) {
                        path.push(Step::ObjectProperty { index: i });
                        if property.key.contains_range(&range) {
                            path.push(Step::ObjectPropertyKey);
                            return Some(path);
                        }
                        if property.value.contains_range(&range) {
                            path.push(Step::ObjectPropertyValue);
                            return self.lookup_expr(&property.value, range, path);
                        }
                        return Some(path);
                    }
                }
            }
            Expr::MemberExpression(node) => {
                if node.object.contains_range(&range) {
                    path.push(Step::MemberExpressionObject);
                    return self.lookup_expr(&node.object, range, path);
                }
                if node.property.contains_range(&range) {
                    path.push(Step::MemberExpressionProperty);
                    return self.lookup_expr(&node.property, range, path);
                }
            }
            Expr::UnaryExpression(node) => {
                let arg = Expr::from(&node.argument);
                if arg.contains_range(&range) {
                    path.push(Step::UnaryArg);
                    return self.lookup_expr(&arg, range, path);
                }
            }
            Expr::IfExpression(node) => {
                if node.cond.contains_range(&range) {
                    path.push(Step::IfExpressionCondition);
                    return self.lookup_expr(&node.cond, range, path);
                }
                if node.then_val.contains_range(&range) {
                    path.push(Step::IfExpressionThen);
                    return self.lookup_body(&node.then_val.body, 0, range, path);
                }
                for (i, else_if) in node.else_ifs.iter().enumerate() {
                    if else_if.contains_range(&range) {
                        path.push(Step::IfExpressionElseIf { index: i });
                        if else_if.cond.contains_range(&range) {
                            path.push(Step::IfExpressionElseIfCond);
                            return self.lookup_expr(&else_if.cond, range, path);
                        }
                        if else_if.then_val.contains_range(&range) {
                            path.push(Step::IfExpressionElseIfBody);
                            return self.lookup_body(&else_if.then_val.body, 0, range, path);
                        }
                        return Some(path);
                    }
                }
                if node.final_else.contains_range(&range) {
                    path.push(Step::IfExpressionElse);
                    return self.lookup_body(&node.final_else.body, 0, range, path);
                }
            }
            Expr::LabelledExpression(node) => {
                if node.expr.contains_range(&range) {
                    path.push(Step::LabeledExpressionExpr);
                    return self.lookup_expr(&node.expr, range, path);
                }
                if node.label.contains_range(&range) {
                    path.push(Step::LabeledExpressionLabel);
                    return Some(path);
                }
            }
            Expr::AscribedExpression(node) => {
                if node.expr.contains_range(&range) {
                    path.push(Step::AscribedExpressionExpr);
                    return self.lookup_expr(&node.expr, range, path);
                }
                // TODO: Check the type annotation.
            }
            Expr::SketchVar(node) => {
                if node.contains_range(&range) {
                    path.push(Step::SketchVar);
                    return Some(path);
                }
            }
            Expr::None(_) => {}
        }

        Some(path)
    }
}

/// Store node paths on the program's AST using the current format.
pub(crate) fn fill_node_paths(program: &mut Node<Program>) {
    fill_node_paths_in_format(program, NodePathFormat::Current);
}

pub(crate) fn fill_node_paths_in_format(program: &mut Node<Program>, format: NodePathFormat) {
    fill_node_paths_body(&mut program.body, NodePath::default(), format);
}

fn fill_node_paths_body_item(item: &mut BodyItem, mut path: NodePath, format: NodePathFormat) {
    match item {
        BodyItem::ImportStatement(node) => {
            node.node_path = Some(path);
            // TODO: Traverse imports.
        }
        BodyItem::ExpressionStatement(node) => {
            node.node_path = Some(path.clone());
            path.push(Step::ExpressionStatementExpr);
            fill_node_paths_expr(&mut node.expression, path, format);
        }
        BodyItem::VariableDeclaration(node) => {
            node.node_path = Some(path.clone());
            path.push(Step::VariableDeclarationDeclaration);
            node.declaration.node_path = Some(path.clone());
            path.push(Step::VariableDeclarationInit);
            fill_node_paths_expr(&mut node.declaration.init, path, format);
        }
        BodyItem::TypeDeclaration(node) => {
            node.node_path = Some(path);
        }
        BodyItem::ReturnStatement(node) => {
            node.node_path = Some(path.clone());
            path.push(Step::ReturnStatementArg);
            fill_node_paths_expr(&mut node.argument, path, format);
        }
    }
}

/// Restore absolute node paths in a function loaded from interpreter memory.
pub(crate) fn fill_function_node_paths(node: &mut BoxNode<FunctionExpression>, path: NodePath) {
    let mut expr = Expr::FunctionExpression(node.clone());
    fill_node_paths_expr(&mut expr, path, NodePathFormat::Current);
    if let Expr::FunctionExpression(restored) = expr {
        *node = restored;
    }
}

fn fill_node_paths_expr(expr: &mut Expr, mut path: NodePath, format: NodePathFormat) {
    match expr {
        Expr::Literal(node) => {
            node.node_path = Some(path);
        }
        Expr::Name(node) => {
            node.node_path = Some(path);
        }
        Expr::TagDeclarator(node) => {
            node.node_path = Some(path);
        }
        Expr::BinaryExpression(node) => {
            node.node_path = Some(path.clone());
            let mut left_path = path.clone();
            left_path.push(Step::BinaryLeft);
            fill_node_paths_binary_part(&mut node.left, left_path, format);
            path.push(Step::BinaryRight);
            fill_node_paths_binary_part(&mut node.right, path, format);
        }
        Expr::FunctionExpression(node) => {
            node.node_path = Some(path.clone());
            if let Some(name) = &mut node.name {
                let mut name_path = path.clone();
                name_path.push(Step::FunctionExpressionName);
                name.node_path = Some(name_path);
            }
            for (i, param) in node.params.iter_mut().enumerate() {
                let mut param_path = path.clone();
                param_path.push(Step::FunctionExpressionParam { index: i });
                param.identifier.node_path = Some(param_path);
            }
            path.push(Step::FunctionExpressionBody);
            node.body.node_path = Some(path.clone());
            for (i, item) in node.body.body.iter_mut().enumerate() {
                let mut item_path = path.clone();
                item_path.push(Step::FunctionExpressionBodyItem { index: i });
                fill_node_paths_body_item(item, item_path, format);
            }
        }
        Expr::CallExpressionKw(node) => fill_node_paths_call(node, path, format),
        Expr::PipeExpression(node) => {
            node.node_path = Some(path.clone());
            for (i, item) in node.body.iter_mut().enumerate() {
                let mut item_path = path.clone();
                item_path.push(Step::PipeBodyItem { index: i });
                fill_node_paths_expr(item, item_path, format);
            }
        }
        Expr::PipeSubstitution(node) => {
            node.node_path = Some(path);
        }
        Expr::ArrayExpression(node) => {
            node.node_path = Some(path.clone());
            for (i, element) in node.elements.iter_mut().enumerate() {
                let mut elem_path = path.clone();
                elem_path.push(Step::ArrayElement { index: i });
                fill_node_paths_expr(element, elem_path, format);
            }
        }
        Expr::ArrayRangeExpression(node) => {
            node.node_path = Some(path.clone());
            let mut start_path = path.clone();
            start_path.push(Step::ArrayRangeStart);
            fill_node_paths_expr(&mut node.start_element, start_path, format);
            path.push(Step::ArrayRangeEnd);
            fill_node_paths_expr(&mut node.end_element, path, format);
        }
        Expr::ObjectExpression(node) => {
            node.node_path = Some(path.clone());
            for (i, property) in node.properties.iter_mut().enumerate() {
                let mut prop_path = path.clone();
                prop_path.push(Step::ObjectProperty { index: i });
                property.node_path = Some(prop_path.clone());
                let mut key_path = prop_path.clone();
                key_path.push(Step::ObjectPropertyKey);
                property.key.node_path = Some(key_path);
                prop_path.push(Step::ObjectPropertyValue);
                fill_node_paths_expr(&mut property.value, prop_path, format);
            }
        }
        Expr::MemberExpression(node) => {
            node.node_path = Some(path.clone());
            let mut obj_path = path.clone();
            obj_path.push(Step::MemberExpressionObject);
            fill_node_paths_expr(&mut node.object, obj_path, format);
            path.push(Step::MemberExpressionProperty);
            fill_node_paths_expr(&mut node.property, path, format);
        }
        Expr::UnaryExpression(node) => {
            node.node_path = Some(path.clone());
            path.push(Step::UnaryArg);
            fill_node_paths_binary_part(&mut node.argument, path, format);
        }
        Expr::IfExpression(node) => {
            node.node_path = Some(path.clone());
            let mut cond_path = path.clone();
            cond_path.push(Step::IfExpressionCondition);
            fill_node_paths_expr(&mut node.cond, cond_path, format);
            let mut then_path = path.clone();
            then_path.push(Step::IfExpressionThen);
            node.then_val.node_path = Some(then_path.clone());
            fill_node_paths_body(&mut node.then_val.body, then_path, format);
            for (i, else_if) in node.else_ifs.iter_mut().enumerate() {
                let mut else_if_path = path.clone();
                else_if_path.push(Step::IfExpressionElseIf { index: i });
                else_if.node_path = Some(else_if_path.clone());
                let mut cond_path = else_if_path.clone();
                cond_path.push(Step::IfExpressionElseIfCond);
                fill_node_paths_expr(&mut else_if.cond, cond_path, format);
                else_if_path.push(Step::IfExpressionElseIfBody);
                else_if.then_val.node_path = Some(else_if_path.clone());
                fill_node_paths_body(&mut else_if.then_val.body, else_if_path, format);
            }
            path.push(Step::IfExpressionElse);
            node.final_else.node_path = Some(path.clone());
            fill_node_paths_body(&mut node.final_else.body, path, format);
        }
        Expr::LabelledExpression(node) => {
            node.node_path = Some(path.clone());
            let mut expr_path = path.clone();
            expr_path.push(Step::LabeledExpressionExpr);
            fill_node_paths_expr(&mut node.expr, expr_path, format);
            path.push(Step::LabeledExpressionLabel);
            node.label.node_path = Some(path);
        }
        Expr::AscribedExpression(node) => {
            node.node_path = Some(path.clone());
            path.push(Step::AscribedExpressionExpr);
            fill_node_paths_expr(&mut node.expr, path, format);
        }
        Expr::SketchVar(node) => {
            path.push(Step::SketchVar);
            node.node_path = Some(path);
        }
        Expr::None(node) => {
            node.node_path = Some(path);
        }
    }
}

fn fill_node_paths_body(body: &mut [BodyItem], path: NodePath, format: NodePathFormat) {
    for (i, item) in body.iter_mut().enumerate() {
        let mut item_path = path.clone();
        item_path.push(Step::ProgramBodyItem { index: i });
        fill_node_paths_body_item(item, item_path, format);
    }
}

fn fill_node_paths_call(node: &mut Node<CallExpressionKw>, mut path: NodePath, format: NodePathFormat) {
    node.node_path = Some(path.clone());
    if format == NodePathFormat::LegacySketch && node.sketch_block().is_some() {
        node.callee.node_path = Some(path.clone());
        // The old parser added `SketchBlockArgs` for every sketch argument,
        // then descended into its value. Scene objects inherit those deeper
        // paths. Source-range lookup stops at `SketchBlockArgs`.
        for (label, arg) in node.iter_arguments_mut() {
            let mut arg_path = path.clone();
            arg_path.push(Step::SketchBlockArgs);
            if let Some(label) = label {
                label.node_path = Some(arg_path.clone());
            }
            fill_node_paths_expr(arg, arg_path, format);
        }
        if let Some(block) = &mut node.block {
            path.push(Step::SketchBlockBody);
            block.node_path = Some(path.clone());
            for (index, item) in block.items.iter_mut().enumerate() {
                let mut item_path = path.clone();
                item_path.push(Step::SketchBlockBodyItem { index });
                fill_node_paths_body_item(item, item_path, format);
            }
        }
        return;
    }
    // Match the current-format steps in `lookup_expr`, including for calls used
    // as binary operands.
    let mut callee_path = path.clone();
    callee_path.push(Step::CallKwCallee);
    node.callee.node_path = Some(callee_path);
    if let Some(unlabeled) = &mut node.unlabeled {
        let mut unlabeled_path = path.clone();
        unlabeled_path.push(Step::CallKwUnlabeledArg);
        fill_node_paths_expr(unlabeled, unlabeled_path, format);
    }
    let is_sketch = node.sketch_block().is_some();
    for (i, arg) in node.arguments.iter_mut().enumerate() {
        if is_sketch && let Some(label) = &mut arg.label {
            let mut label_path = path.clone();
            label_path.push(Step::CallKwArgs);
            label.node_path = Some(label_path);
        }
        let mut arg_path = path.clone();
        arg_path.push(Step::CallKwArg { index: i });
        fill_node_paths_expr(&mut arg.arg, arg_path, format);
    }
    if let Some(block) = &mut node.block {
        path.push(Step::CallKwBlock);
        block.node_path = Some(path.clone());
        for (i, item) in block.items.iter_mut().enumerate() {
            let mut item_path = path.clone();
            item_path.push(Step::BlockItem { index: i });
            fill_node_paths_body_item(item, item_path, format);
        }
    }
}

fn fill_node_paths_binary_part(part: &mut BinaryPart, mut path: NodePath, format: NodePathFormat) {
    match part {
        BinaryPart::Literal(node) => {
            node.node_path = Some(path);
        }
        BinaryPart::Name(node) => {
            node.node_path = Some(path);
        }
        BinaryPart::BinaryExpression(node) => {
            node.node_path = Some(path.clone());
            let mut left_path = path.clone();
            left_path.push(Step::BinaryLeft);
            fill_node_paths_binary_part(&mut node.left, left_path, format);
            path.push(Step::BinaryRight);
            fill_node_paths_binary_part(&mut node.right, path, format);
        }
        BinaryPart::CallExpressionKw(node) => fill_node_paths_call(node, path, format),
        BinaryPart::UnaryExpression(node) => {
            node.node_path = Some(path.clone());
            path.push(Step::UnaryArg);
            fill_node_paths_binary_part(&mut node.argument, path, format);
        }
        BinaryPart::MemberExpression(node) => {
            node.node_path = Some(path.clone());
            let mut obj_path = path.clone();
            obj_path.push(Step::MemberExpressionObject);
            fill_node_paths_expr(&mut node.object, obj_path, format);
            path.push(Step::MemberExpressionProperty);
            fill_node_paths_expr(&mut node.property, path, format);
        }
        BinaryPart::ArrayExpression(node) => {
            node.node_path = Some(path.clone());
            for (i, element) in node.elements.iter_mut().enumerate() {
                let mut elem_path = path.clone();
                elem_path.push(Step::ArrayElement { index: i });
                fill_node_paths_expr(element, elem_path, format);
            }
        }
        BinaryPart::ArrayRangeExpression(node) => {
            node.node_path = Some(path.clone());
            let mut start_path = path.clone();
            start_path.push(Step::ArrayRangeStart);
            fill_node_paths_expr(&mut node.start_element, start_path, format);
            path.push(Step::ArrayRangeEnd);
            fill_node_paths_expr(&mut node.end_element, path, format);
        }
        BinaryPart::ObjectExpression(node) => {
            node.node_path = Some(path.clone());
            for (i, property) in node.properties.iter_mut().enumerate() {
                let mut prop_path = path.clone();
                prop_path.push(Step::ObjectProperty { index: i });
                property.node_path = Some(prop_path.clone());
                let mut key_path = prop_path.clone();
                key_path.push(Step::ObjectPropertyKey);
                property.key.node_path = Some(key_path);
                prop_path.push(Step::ObjectPropertyValue);
                fill_node_paths_expr(&mut property.value, prop_path, format);
            }
        }
        BinaryPart::IfExpression(node) => {
            node.node_path = Some(path.clone());
            let mut cond_path = path.clone();
            cond_path.push(Step::IfExpressionCondition);
            fill_node_paths_expr(&mut node.cond, cond_path, format);
            let mut then_path = path.clone();
            then_path.push(Step::IfExpressionThen);
            node.then_val.node_path = Some(then_path.clone());
            fill_node_paths_body(&mut node.then_val.body, then_path, format);
            for (i, else_if) in node.else_ifs.iter_mut().enumerate() {
                let mut else_if_path = path.clone();
                else_if_path.push(Step::IfExpressionElseIf { index: i });
                else_if.node_path = Some(else_if_path.clone());
                let mut cond_path = else_if_path.clone();
                cond_path.push(Step::IfExpressionElseIfCond);
                fill_node_paths_expr(&mut else_if.cond, cond_path, format);
                else_if_path.push(Step::IfExpressionElseIfBody);
                else_if.then_val.node_path = Some(else_if_path.clone());
                fill_node_paths_body(&mut else_if.then_val.body, else_if_path, format);
            }
            path.push(Step::IfExpressionElse);
            node.final_else.node_path = Some(path.clone());
            fill_node_paths_body(&mut node.final_else.body, path, format);
        }
        BinaryPart::AscribedExpression(node) => {
            node.node_path = Some(path.clone());
            path.push(Step::AscribedExpressionExpr);
            fill_node_paths_expr(&mut node.expr, path, format);
        }
        BinaryPart::SketchVar(node) => {
            path.push(Step::SketchVar);
            node.node_path = Some(path);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ModuleId;

    fn range(start: usize, end: usize) -> SourceRange {
        SourceRange::new(start, end, ModuleId::default())
    }

    #[test]
    fn sketch_argument_label_resolves_to_the_argument_list() {
        let code = "@settings(kclVersion = \"3.0\")\nsketch(on = XY) {}";
        let program = crate::Program::parse_no_errs(code).unwrap();
        let start = code.find("on = XY").unwrap();
        let resolved = program
            .node_path_from_range(0, range(start, start + "on".len()))
            .unwrap();
        assert_eq!(
            resolved.steps,
            [
                Step::ProgramBodyItem { index: 0 },
                Step::ExpressionStatementExpr,
                Step::CallKwArgs
            ]
        );
        let BodyItem::ExpressionStatement(stmt) = &program.ast.body[0] else {
            panic!("expected a sketch expression statement")
        };
        let Expr::CallExpressionKw(call) = &stmt.expression else {
            panic!("expected a sketch call")
        };
        assert_eq!(call.arguments[0].label.as_ref().unwrap().node_path, Some(resolved));
    }

    #[test]
    fn historical_sketch_lookup_selects_the_sketch_or_its_argument_list() {
        let code = "@settings(kclVersion = 3.0)\nsketch(on = XY) {}";
        let mut ast = crate::Program::parse_no_errs(code).unwrap().ast;
        let format = NodePathFormat::LegacySketch;
        fill_node_paths_in_format(&mut ast, format);
        let BodyItem::ExpressionStatement(stmt) = &ast.body[0] else {
            panic!("expected a sketch")
        };
        let Expr::CallExpressionKw(call) = &stmt.expression else {
            panic!("expected a sketch call")
        };
        let sketch = vec![Step::ProgramBodyItem { index: 0 }, Step::ExpressionStatementExpr];
        let mut args = sketch.clone();
        args.push(Step::SketchBlockArgs);
        for (token, stored, expected) in [
            ("sketch", &call.callee.node_path, &sketch),
            ("on", &call.arguments[0].label.as_ref().unwrap().node_path, &args),
        ] {
            let start = code.rfind(token).unwrap();
            let range = range(start, start + token.len());
            assert_eq!(
                &format
                    .lookup_body(&ast.body, 0, range, Default::default())
                    .unwrap()
                    .steps,
                expected
            );
            assert_eq!(&stored.as_ref().unwrap().steps, expected);
        }
    }

    // Simulation tests cannot call these Rust lookup and traversal functions.
    // Check that they find the same source locations after a JSON round trip,
    // even if the AST and path representation change.
    #[test]
    fn sketch_source_lookup_agrees_with_traversal_after_transport() {
        let code = r#"@settings(kclVersion = "3.0", experimentalFeatures = allow)
planeArg = XY
fn makeProfile() {
  return sketch(on = planeArg) {
    arc1 = arc(start = [var 1mm, 0mm], end = [0mm, var 2mm], center = [0mm, 0mm])
    guess = var
  }
}
// First statements in different sketches must have different paths.
sketch(on = YZ) {
  marker = point(at = [var 7mm, var 8mm])
}
"#;
        let parsed = crate::Program::parse_no_errs(code).unwrap();
        let serialized = serde_json::to_value(&parsed.ast).unwrap();
        let mut restored: Node<Program> = serde_json::from_value(serialized).unwrap();
        // JSON omits node paths. Rebuild them for the walker, then compare them
        // with the paths computed from source ranges.
        fill_node_paths(&mut restored);
        let programs = ProgramLookup::new(restored.clone(), Default::default());

        let needles = [
            "planeArg",
            "arc(start = [var 1mm, 0mm], end = [0mm, var 2mm], center = [0mm, 0mm])",
            "var 1mm",
            "var 2mm",
            "var\n",
            "point(at = [var 7mm, var 8mm])",
            "var 7mm",
            "var 8mm",
        ];
        let mut paths = Vec::new();
        for needle in needles {
            let start = code.rfind(needle).unwrap();
            let text = needle.trim_end();
            let source_range = range(start, start + text.len());
            let resolved = NodePath::from_range(&programs, 0, source_range).unwrap();
            let visited = std::cell::RefCell::new(Vec::new());
            crate::walk::walk(&restored, |node: crate::walk::Node<'_>| {
                if SourceRange::try_from(&node).ok() == Some(source_range)
                    && let Some(path) = Option::<NodePath>::try_from(&node).unwrap()
                {
                    visited.borrow_mut().push(path);
                }
                Ok::<_, anyhow::Error>(true)
            })
            .unwrap();
            assert!(visited.borrow().contains(&resolved), "source lookup for `{text}`");
            assert!(
                !paths.contains(&resolved),
                "distinct sketch locations share a path: `{text}`"
            );
            paths.push(resolved);
        }
    }

    #[test]
    fn trailing_block_survives_transport_and_source_lookup() {
        use crate::parsing::ast::types::Block;
        use crate::parsing::ast::types::BoxNode;

        // Assemble the block from parsed statements so its children retain real source locations.
        let code = "1 + shapes::draw(2, scale = 3)\nwidth = 4mm";
        let module = ModuleId::from_usize(7);
        let mut ast = crate::parsing::parse_str(code, module).parse_errs_as_err().unwrap().ast;
        let items = ast.body.split_off(1);
        let block = Node::new(
            Block {
                items,
                ..Default::default()
            },
            code.find("width").unwrap(),
            code.len(),
            module,
        );
        let BodyItem::ExpressionStatement(stmt) = &mut ast.body[0] else {
            panic!("expected expression statement");
        };
        stmt.end = code.len();
        let Expr::BinaryExpression(binary) = &mut stmt.expression else {
            panic!("expected binary expression");
        };
        binary.end = code.len();
        let BinaryPart::CallExpressionKw(call) = &mut binary.right else {
            panic!("expected call operand");
        };
        let ordinary_digest = call.clone().compute_digest();
        call.end = code.len();
        call.block = Some(BoxNode::new(block));
        assert_ne!(call.compute_digest(), ordinary_digest);

        let mut restored: Node<Program> = serde_json::from_value(serde_json::to_value(&ast).unwrap()).unwrap();
        fill_node_paths(&mut restored);
        assert_eq!(
            restored.recast_top(&Default::default(), 0).trim_end(),
            "1 + shapes::draw(2, scale = 3) {\n  width = 4mm\n}"
        );

        let literal = SourceRange::new(code.find("4mm").unwrap(), code.len(), module);
        let path = NodePath::from_body(&restored.body, 0, literal, NodePath::default()).unwrap();
        assert!(path.steps.contains(&Step::BinaryRight));
        assert!(path.steps.contains(&Step::CallKwBlock));
        let visited = std::cell::Cell::new(false);
        crate::walk::walk(&restored, |node| {
            if let crate::walk::Node::Literal(node) = node
                && SourceRange::from(node) == literal
            {
                assert_eq!(node.node_path.as_ref(), Some(&path));
                visited.set(true);
            }
            Ok::<_, anyhow::Error>(true)
        })
        .unwrap();
        assert!(visited.get());
    }

    #[test]
    fn test_node_path_from_range() {
        // Read the contents of the file.
        let contents = std::fs::read_to_string("tests/misc/cube.kcl").unwrap();
        let program = crate::Program::parse_no_errs(&contents).unwrap();
        let module_infos = indexmap::IndexMap::from([(
            ModuleId::default(),
            crate::modules::ModuleInfo {
                id: ModuleId::default(),
                path: crate::modules::ModulePath::Main,
                repr: crate::modules::ModuleRepr::Kcl(program.ast.clone().into(), None),
            },
        )]);
        let programs = crate::execution::ProgramLookup::new(program.ast, module_infos);

        // fn cube(sideLength, center) {
        //    ^^^^
        assert_eq!(
            NodePath::from_range(&programs, 0, range(38, 42)).unwrap(),
            NodePath {
                steps: vec![Step::ProgramBodyItem { index: 0 }, Step::VariableDeclarationDeclaration],
            }
        );
        // fn cube(sideLength, center) {
        //                     ^^^^^^
        assert_eq!(
            NodePath::from_range(&programs, 0, range(55, 61)).unwrap(),
            NodePath {
                steps: vec![
                    Step::ProgramBodyItem { index: 0 },
                    Step::VariableDeclarationDeclaration,
                    Step::VariableDeclarationInit,
                    Step::FunctionExpressionParam { index: 1 }
                ],
            }
        );
        // |> line(endAbsolute = p1)
        //                       ^^
        assert_eq!(
            NodePath::from_range(&programs, 0, range(293, 295)).unwrap(),
            NodePath {
                steps: vec![
                    Step::ProgramBodyItem { index: 0 },
                    Step::VariableDeclarationDeclaration,
                    Step::VariableDeclarationInit,
                    Step::FunctionExpressionBody,
                    Step::FunctionExpressionBodyItem { index: 7 },
                    Step::ReturnStatementArg,
                    Step::PipeBodyItem { index: 2 },
                    Step::CallKwArg { index: 0 },
                ],
            }
        );
        // myCube = cube(sideLength = 40, center = [0, 0])
        //                                             ^
        assert_eq!(
            NodePath::from_range(&programs, 0, range(485, 486)).unwrap(),
            NodePath {
                steps: vec![
                    Step::ProgramBodyItem { index: 1 },
                    Step::VariableDeclarationDeclaration,
                    Step::VariableDeclarationInit,
                    Step::CallKwArg { index: 1 },
                    Step::ArrayElement { index: 1 }
                ],
            }
        );
    }

    /// A range anywhere inside a type declaration resolves to the declaration
    /// statement, never to something within it. `Step` has no variant that could
    /// name a position inside one, so this is the only answer the type can give,
    /// and nothing needs a finer one: a type declaration emits no operation.
    ///
    /// The TypeScript side answers identically -- `moreNodePathFromSourceRange`
    /// has no `TypeDeclaration` branch, so it returns the statement's path. This
    /// test and its TypeScript counterpart pin that agreement, so teaching one
    /// side to descend without the other fails a test rather than resolving a
    /// range to the wrong node.
    #[test]
    fn type_declaration_resolves_to_the_statement() {
        let code = "@settings(experimentalFeatures = allow)\ntype Color { | Red | Green }\nshade = Color::Red\n";
        let program = crate::Program::parse_no_errs(code).unwrap();
        let module_infos = indexmap::IndexMap::from([(
            ModuleId::default(),
            crate::modules::ModuleInfo {
                id: ModuleId::default(),
                path: crate::modules::ModulePath::Main,
                repr: crate::modules::ModuleRepr::Kcl(program.ast.clone().into(), None),
            },
        )]);
        let programs = crate::execution::ProgramLookup::new(program.ast, module_infos);

        let statement = NodePath {
            steps: vec![Step::ProgramBodyItem { index: 0 }],
        };
        // The declared name, a variant, and the enum body all answer the same way.
        for needle in ["Color", "Red", "{ | Red | Green }"] {
            let start = code.find(needle).unwrap();
            assert_eq!(
                NodePath::from_range(&programs, 0, range(start, start + needle.len())).unwrap(),
                statement,
                "range covering `{needle}`"
            );
        }

        // For contrast, a range in the following statement is reached normally, so
        // the assertions above are about type declarations rather than about
        // `from_range` returning the enclosing statement for everything.
        let use_site = code.find("Color::Red").unwrap();
        assert_eq!(
            NodePath::from_range(&programs, 0, range(use_site, use_site + "Color::Red".len())).unwrap(),
            NodePath {
                steps: vec![
                    Step::ProgramBodyItem { index: 1 },
                    Step::VariableDeclarationDeclaration,
                    Step::VariableDeclarationInit,
                ],
            }
        );
    }

    /// `fill_node_paths` gives a type declaration its own path and stops, the same
    /// way it treats an import statement.
    #[test]
    fn test_fill_node_paths_type_declaration() {
        let code = "@settings(experimentalFeatures = allow)\ntype Color { | Red | Green }\n";
        let parsed = crate::Program::parse_no_errs(code).unwrap();
        let mut ast = parsed.ast;
        fill_node_paths(&mut ast);

        let ty_decl = match &ast.body[0] {
            BodyItem::TypeDeclaration(n) => n,
            _ => panic!("expected TypeDeclaration"),
        };
        assert_eq!(
            ty_decl.node_path,
            Some(NodePath {
                steps: vec![Step::ProgramBodyItem { index: 0 }]
            })
        );
    }

    #[test]
    fn test_fill_node_paths_simple() {
        let code = "x = 5\n";
        let parsed = crate::Program::parse_no_errs(code).unwrap();
        let mut ast = parsed.ast;
        fill_node_paths(&mut ast);

        // VariableDeclaration
        let var_decl = match &ast.body[0] {
            BodyItem::VariableDeclaration(n) => n,
            _ => panic!("expected VariableDeclaration"),
        };
        assert_eq!(
            var_decl.node_path,
            Some(NodePath {
                steps: vec![Step::ProgramBodyItem { index: 0 }]
            })
        );
        // VariableDeclarator
        assert_eq!(
            var_decl.declaration.node_path,
            Some(NodePath {
                steps: vec![Step::ProgramBodyItem { index: 0 }, Step::VariableDeclarationDeclaration],
            })
        );
        // Init (Literal 5)
        match &var_decl.declaration.init {
            Expr::Literal(lit) => {
                assert_eq!(
                    lit.node_path,
                    Some(NodePath {
                        steps: vec![
                            Step::ProgramBodyItem { index: 0 },
                            Step::VariableDeclarationDeclaration,
                            Step::VariableDeclarationInit,
                        ],
                    })
                );
            }
            _ => panic!("expected Literal"),
        }
    }

    #[test]
    fn test_fill_node_paths_array() {
        let code = "x = [1, 2, 3]\n";
        let parsed = crate::Program::parse_no_errs(code).unwrap();
        let mut ast = parsed.ast;
        fill_node_paths(&mut ast);

        let var_decl = match &ast.body[0] {
            BodyItem::VariableDeclaration(n) => n,
            _ => panic!("expected VariableDeclaration"),
        };
        let arr = match &var_decl.declaration.init {
            Expr::ArrayExpression(n) => n,
            _ => panic!("expected ArrayExpression"),
        };
        assert_eq!(
            arr.node_path,
            Some(NodePath {
                steps: vec![
                    Step::ProgramBodyItem { index: 0 },
                    Step::VariableDeclarationDeclaration,
                    Step::VariableDeclarationInit,
                ],
            })
        );
        // Second element
        match &arr.elements[1] {
            Expr::Literal(lit) => {
                assert_eq!(
                    lit.node_path,
                    Some(NodePath {
                        steps: vec![
                            Step::ProgramBodyItem { index: 0 },
                            Step::VariableDeclarationDeclaration,
                            Step::VariableDeclarationInit,
                            Step::ArrayElement { index: 1 },
                        ],
                    })
                );
            }
            _ => panic!("expected Literal"),
        }
    }

    #[test]
    fn test_fill_node_paths_pipe_call() {
        let code = "x = startSketchOn(XY)\n  |> line(endAbsolute = [0, 1])\n";
        let parsed = crate::Program::parse_no_errs(code).unwrap();
        let mut ast = parsed.ast;
        fill_node_paths(&mut ast);

        let var_decl = match &ast.body[0] {
            BodyItem::VariableDeclaration(n) => n,
            _ => panic!("expected VariableDeclaration"),
        };
        let pipe = match &var_decl.declaration.init {
            Expr::PipeExpression(n) => n,
            _ => panic!("expected PipeExpression"),
        };
        let base_path = vec![
            Step::ProgramBodyItem { index: 0 },
            Step::VariableDeclarationDeclaration,
            Step::VariableDeclarationInit,
        ];
        assert_eq!(
            pipe.node_path,
            Some(NodePath {
                steps: base_path.clone()
            })
        );

        // Second pipe item (line call)
        let line_call = match &pipe.body[1] {
            Expr::CallExpressionKw(n) => n,
            _ => panic!("expected CallExpressionKw"),
        };
        let mut call_path = base_path;
        call_path.push(Step::PipeBodyItem { index: 1 });
        assert_eq!(
            line_call.node_path,
            Some(NodePath {
                steps: call_path.clone()
            })
        );

        // Callee
        let mut callee_path = call_path.clone();
        callee_path.push(Step::CallKwCallee);
        assert_eq!(line_call.callee.node_path, Some(NodePath { steps: callee_path }));

        // Argument value ([0, 1])
        let arr = match &line_call.arguments[0].arg {
            Expr::ArrayExpression(n) => n,
            _ => panic!("expected ArrayExpression"),
        };
        let mut arg_path = call_path.clone();
        arg_path.push(Step::CallKwArg { index: 0 });
        assert_eq!(
            arr.node_path,
            Some(NodePath {
                steps: arg_path.clone()
            })
        );

        // First array element (0)
        match &arr.elements[0] {
            Expr::Literal(lit) => {
                let mut elem_path = arg_path;
                elem_path.push(Step::ArrayElement { index: 0 });
                assert_eq!(lit.node_path, Some(NodePath { steps: elem_path }));
            }
            _ => panic!("expected Literal"),
        }
    }

    /// Verify that fill_node_paths produces the same paths as from_range for
    /// leaf nodes in the cube.kcl test file.
    #[test]
    fn test_fill_node_paths_matches_from_range() {
        let contents = std::fs::read_to_string("tests/misc/cube.kcl").unwrap();
        let program = crate::Program::parse_no_errs(&contents).unwrap();
        let mut ast = program.ast.clone();
        fill_node_paths(&mut ast);

        let module_infos = indexmap::IndexMap::from([(
            ModuleId::default(),
            crate::modules::ModuleInfo {
                id: ModuleId::default(),
                path: crate::modules::ModulePath::Main,
                repr: crate::modules::ModuleRepr::Kcl(program.ast.clone().into(), None),
            },
        )]);
        let programs = crate::execution::ProgramLookup::new(program.ast, module_infos);

        // Navigate to: myCube = cube(sideLength = 40, center = [0, 0])
        //                                                          ^
        // body[1] -> VarDecl -> declaration -> init -> CallKw -> args[1] -> arr -> elements[1]
        let var_decl = match &ast.body[1] {
            BodyItem::VariableDeclaration(n) => n,
            _ => panic!("expected VariableDeclaration"),
        };
        let call = match &var_decl.declaration.init {
            Expr::CallExpressionKw(n) => n,
            _ => panic!("expected CallExpressionKw"),
        };
        let arr = match &call.arguments[1].arg {
            Expr::ArrayExpression(n) => n,
            _ => panic!("expected ArrayExpression"),
        };
        let elem = match &arr.elements[1] {
            Expr::Literal(n) => n,
            _ => panic!("expected Literal"),
        };
        // Compare fill_node_paths result with from_range result for this leaf.
        let from_range_path = NodePath::from_range(&programs, 0, elem.as_source_range()).unwrap();
        assert_eq!(elem.node_path.as_ref().unwrap(), &from_range_path);

        // Navigate to: fn cube(sideLength, center) { ... }
        //                                  ^^^^^^
        // body[0] -> VarDecl -> declaration -> init -> FunctionExpr -> params[1]
        let fn_decl = match &ast.body[0] {
            BodyItem::VariableDeclaration(n) => n,
            _ => panic!("expected VariableDeclaration"),
        };
        let func = match &fn_decl.declaration.init {
            Expr::FunctionExpression(n) => n,
            _ => panic!("expected FunctionExpression"),
        };
        let param_ident = &func.params[1].identifier;
        let from_range_path = NodePath::from_range(&programs, 0, param_ident.as_source_range()).unwrap();
        assert_eq!(param_ident.node_path.as_ref().unwrap(), &from_range_path);

        // Navigate deep into pipe: |> line(endAbsolute = p1)
        //                                                ^^
        // body[0] -> VarDecl -> decl -> init -> FuncExpr -> body.body[7] -> ReturnStmt -> arg
        //   -> PipeExpr -> body[2] -> CallKw -> args[0] -> arg (Name "p1")
        let ret_stmt = match &func.body.body[7] {
            BodyItem::ReturnStatement(n) => n,
            _ => panic!("expected ReturnStatement"),
        };
        let pipe = match &ret_stmt.argument {
            Expr::PipeExpression(n) => n,
            _ => panic!("expected PipeExpression"),
        };
        let line_call = match &pipe.body[2] {
            Expr::CallExpressionKw(n) => n,
            _ => panic!("expected CallExpressionKw"),
        };
        let p1_arg = &line_call.arguments[0].arg;
        let p1_range = match p1_arg {
            Expr::Name(n) => n.as_source_range(),
            _ => panic!("expected Name"),
        };
        let from_range_path = NodePath::from_range(&programs, 0, p1_range).unwrap();
        let fill_path = match p1_arg {
            Expr::Name(n) => n.node_path.as_ref().unwrap(),
            _ => unreachable!(),
        };
        assert_eq!(fill_path, &from_range_path);
    }

    #[test]
    fn test_node_path_from_range_import() {
        let code = r#"import "cube.step" as cube
import "cylinder.kcl" as cylinder
"#;
        let program = crate::Program::parse_no_errs(code).unwrap();
        let module_infos = indexmap::IndexMap::from([(
            ModuleId::default(),
            crate::modules::ModuleInfo {
                id: ModuleId::default(),
                path: crate::modules::ModulePath::Main,
                repr: crate::modules::ModuleRepr::Kcl(program.ast.clone().into(), None),
            },
        )]);
        let programs = crate::execution::ProgramLookup::new(program.ast, module_infos);
        // The entire cylinder import statement.
        assert_eq!(
            NodePath::from_range(&programs, 0, range(27, 60)).unwrap(),
            NodePath {
                steps: vec![Step::ProgramBodyItem { index: 1 }],
            }
        );
    }
}
