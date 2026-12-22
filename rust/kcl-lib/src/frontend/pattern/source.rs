use std::cell::RefCell;

use kcl_api::SourceRef;

use crate::SourceRange;
use crate::errors::KclError;
use crate::frontend::create_index_expression;
use crate::parsing::ast::types as ast;
use crate::walk::Node as WalkNode;
use crate::walk::NodeMut;
use crate::walk::Visitable;
use crate::walk::traverse::TraversalReturn;
use crate::walk::traverse::Visitor;
use crate::walk::traverse::dfs_mut;

struct Target<'a> {
    range: SourceRange,
    path: Option<&'a ast::NodePath>,
}

impl<'a> Target<'a> {
    fn new(source: &'a SourceRef) -> Result<Self, KclError> {
        let (range, path) = match source {
            SourceRef::Simple { range, node_path } => (*range, node_path.as_ref()),
            SourceRef::BackTrace { ranges } => {
                let [(range, path)] = ranges.as_slice() else {
                    return Err(KclError::refactor("Expected a single pattern source".to_owned()));
                };
                (*range, path.as_ref())
            }
        };
        Ok(Self { range, path })
    }

    fn matches(&self, expr: &ast::Expr) -> bool {
        self.matches_node(SourceRange::from(expr), expr.node_path())
    }

    fn matches_node(&self, range: SourceRange, path: Option<&ast::NodePath>) -> bool {
        match self.path {
            Some(target) => path == Some(target),
            None => range == self.range,
        }
    }
}

pub(in crate::frontend) fn pattern_initializer(
    ast: &ast::Node<ast::Program>,
    source: &SourceRef,
) -> Result<ast::Expr, KclError> {
    let search = FindInitializer {
        target: Target::new(source)?,
        found: RefCell::new(None),
    };
    WalkNode::from(ast).visit(&search)?;
    search
        .found
        .into_inner()
        .ok_or_else(|| KclError::refactor("Could not find the pattern source".to_owned()))
}

struct FindInitializer<'a> {
    target: Target<'a>,
    found: RefCell<Option<ast::Expr>>,
}

impl<'tree> crate::walk::Visitor<'tree> for &FindInitializer<'_> {
    type Error = KclError;

    fn visit_node(&self, node: WalkNode<'tree>) -> Result<bool, Self::Error> {
        let expr = match node {
            WalkNode::VariableDeclaration(declaration) => Some(&declaration.declaration.init),
            WalkNode::ExpressionStatement(statement) => Some(&statement.expression),
            _ => None,
        };
        if let Some(expr) = expr
            && self.target.matches(expr)
        {
            *self.found.borrow_mut() = Some(expr.clone());
            return Ok(false);
        }
        for child in node.children() {
            if !child.visit(*self)? {
                return Ok(false);
            }
        }
        Ok(true)
    }
}

pub(in crate::frontend) fn replace_pattern_initializer(
    ast: &mut ast::Node<ast::Program>,
    source: &SourceRef,
    value: ast::Expr,
) -> Result<(), KclError> {
    let mut visitor = ReplaceInitializer {
        target: Target::new(source)?,
        value: Some(value),
    };
    if dfs_mut(ast, &mut visitor).is_break() {
        Ok(())
    } else {
        Err(KclError::refactor("Could not find the pattern source".to_owned()))
    }
}

struct ReplaceInitializer<'a> {
    target: Target<'a>,
    value: Option<ast::Expr>,
}

impl Visitor for ReplaceInitializer<'_> {
    type Break = ();
    type Continue = ();

    fn visit(&mut self, node: NodeMut<'_>) -> TraversalReturn<(), ()> {
        let expr = match node {
            NodeMut::VariableDeclaration(declaration) => Some(&mut declaration.declaration.init),
            NodeMut::ExpressionStatement(statement) => Some(&mut statement.expression),
            _ => None,
        };
        if let Some(expr) = expr
            && self.target.matches(expr)
            && let Some(mut value) = self.value.take()
        {
            if let ast::Expr::ArrayExpression(array) = &mut value {
                let range = SourceRange::from(&*expr);
                array.start = range.start();
                array.end = range.end();
                array.module_id = range.module_id();
                array.node_path = expr.node_path().cloned();
            }
            *expr = value;
            return TraversalReturn::new_break(());
        }
        TraversalReturn::new_continue(())
    }

    fn finish(&mut self, _node: NodeMut<'_>) {}
}

fn member_indices(expr: &ast::Expr, target: &Target<'_>) -> Option<Vec<usize>> {
    let ast::Expr::ArrayExpression(array) = expr else {
        return None;
    };
    for (index, element) in array.elements.iter().enumerate() {
        if !matches!(element, ast::Expr::ArrayExpression(_)) && target.matches(element) {
            return Some(vec![index]);
        }
        if let Some(mut indices) = member_indices(element, target) {
            indices.insert(0, index);
            return Some(indices);
        }
    }
    None
}

pub(in crate::frontend) fn array_member_reference(
    ast: &ast::Node<ast::Program>,
    source: &SourceRef,
) -> Option<ast::Expr> {
    let search = FindArrayReference {
        target: Target::new(source).ok()?,
        found: RefCell::new(None),
    };
    WalkNode::from(ast).visit(&search).ok()?;
    search.found.into_inner()
}

struct FindArrayReference<'a> {
    target: Target<'a>,
    found: RefCell<Option<ast::Expr>>,
}

impl<'tree> crate::walk::Visitor<'tree> for &FindArrayReference<'_> {
    type Error = KclError;

    fn visit_node(&self, node: WalkNode<'tree>) -> Result<bool, Self::Error> {
        if let WalkNode::VariableDeclaration(declaration) = node
            && let Some(indices) = member_indices(&declaration.declaration.init, &self.target)
        {
            let mut reference = ast::Expr::Name(ast::BoxNode::new(ast::Name::new(declaration.name())));
            for index in indices {
                reference = create_index_expression(reference, index);
            }
            *self.found.borrow_mut() = Some(reference);
            return Ok(false);
        }
        for child in node.children() {
            if !child.visit(*self)? {
                return Ok(false);
            }
        }
        Ok(true)
    }
}

pub(in crate::frontend) fn array_member_source(
    ast: &ast::Node<ast::Program>,
    generator: &SourceRef,
    instance: usize,
    element: usize,
) -> Result<SourceRef, KclError> {
    let initializer = pattern_initializer(ast, generator)?;
    let ast::Expr::ArrayExpression(instances) = initializer else {
        return Err(KclError::refactor("Expected materialized pattern instances".to_owned()));
    };
    let Some(ast::Expr::ArrayExpression(elements)) = instances.elements.get(instance) else {
        return Err(KclError::refactor("Could not find the pattern instance".to_owned()));
    };
    let Some(expr) = elements.elements.get(element) else {
        return Err(KclError::refactor("Could not find the pattern element".to_owned()));
    };
    Ok(SourceRef::new(SourceRange::from(expr), expr.node_path().cloned()))
}

pub(in crate::frontend) fn remove_array_member(
    ast: &mut ast::Node<ast::Program>,
    source: &SourceRef,
) -> Result<bool, KclError> {
    let mut visitor = RemoveArrayMember {
        target: Target::new(source)?,
    };
    Ok(dfs_mut(ast, &mut visitor).is_break())
}

struct RemoveArrayMember<'a> {
    target: Target<'a>,
}

fn remove_member(expr: &mut ast::Expr, target: &Target<'_>) -> bool {
    let ast::Expr::ArrayExpression(array) = expr else {
        return false;
    };
    for element in &mut array.elements {
        if !matches!(element, ast::Expr::ArrayExpression(_)) && target.matches(element) {
            *element = deleted_slot();
            return true;
        }
        if remove_member(element, target) {
            return true;
        }
    }
    false
}

impl Visitor for RemoveArrayMember<'_> {
    type Break = ();
    type Continue = ();

    fn visit(&mut self, node: NodeMut<'_>) -> TraversalReturn<(), ()> {
        let expr = match node {
            NodeMut::VariableDeclaration(declaration) => Some(&mut declaration.declaration.init),
            NodeMut::ExpressionStatement(statement) => Some(&mut statement.expression),
            _ => None,
        };
        if let Some(expr) = expr
            && remove_member(expr, &self.target)
        {
            return TraversalReturn::new_break(());
        }
        TraversalReturn::new_continue(())
    }

    fn finish(&mut self, _node: NodeMut<'_>) {}
}

pub(in crate::frontend) fn remove_array_member_aliases(
    ast: &mut ast::Node<ast::Program>,
    sketch_source: &SourceRef,
    name: &str,
) -> Result<(), KclError> {
    let mut visitor = RemoveAliases {
        target: Target::new(sketch_source)?,
        name,
    };
    if dfs_mut(ast, &mut visitor).is_break() {
        Ok(())
    } else {
        Err(KclError::refactor("Could not find the pattern sketch".to_owned()))
    }
}

struct RemoveAliases<'a> {
    target: Target<'a>,
    name: &'a str,
}

fn deleted_slot() -> ast::Expr {
    // Empty arrays keep deleted instance slots valid KCL without shifting later indices.
    ast::ArrayExpression::new(Vec::new()).into()
}

fn remove_aliases(expr: &mut ast::Expr, name: &str) {
    let ast::Expr::ArrayExpression(array) = expr else {
        return;
    };
    for element in &mut array.elements {
        if element.ident_name() == Some(name) {
            *element = deleted_slot();
        } else {
            remove_aliases(element, name);
        }
    }
}

impl Visitor for RemoveAliases<'_> {
    type Break = ();
    type Continue = ();

    fn visit(&mut self, node: NodeMut<'_>) -> TraversalReturn<(), ()> {
        if let NodeMut::SketchBlock(block) = node
            && self
                .target
                .matches_node(SourceRange::from(&*block), block.node_path.as_ref())
        {
            for item in &mut block.body.items {
                if let ast::BodyItem::VariableDeclaration(declaration) = item {
                    remove_aliases(&mut declaration.declaration.init, self.name);
                }
            }
            return TraversalReturn::new_break(());
        }
        TraversalReturn::new_continue(())
    }

    fn finish(&mut self, _node: NodeMut<'_>) {}
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(code: &str) -> ast::Node<ast::Program> {
        let mut ast = crate::parsing::top_level_parse(code).unwrap();
        ast::fill_node_paths(&mut ast);
        ast
    }

    fn initializer(ast: &ast::Node<ast::Program>, index: usize) -> &ast::Expr {
        let ast::BodyItem::VariableDeclaration(declaration) = &ast.body[index] else {
            panic!("Expected a variable declaration");
        };
        &declaration.declaration.init
    }

    fn source(expr: &ast::Expr) -> SourceRef {
        SourceRef::new(SourceRange::from(expr), expr.node_path().cloned())
    }

    #[test]
    fn initializer_edit_preserves_declaration_comments_and_uses_path_over_stale_range() {
        let mut ast = parse("// Keep this note\ninstances = pattern([first], guide = guide, count = 3)\nother = 42\n");
        let mut target = source(initializer(&ast, 0));
        let SourceRef::Simple { range, .. } = &mut target else {
            panic!("Expected a simple source");
        };
        *range = SourceRange::from(initializer(&ast, 1));
        assert!(matches!(
            pattern_initializer(&ast, &target).unwrap(),
            ast::Expr::CallExpressionKw(_)
        ));
        let replacement = initializer(&parse("value = [[first], [line(start = [0, 0], end = [1, 0])]]"), 0).clone();
        replace_pattern_initializer(&mut ast, &target, replacement).unwrap();
        let text = ast.recast_top(&Default::default(), 0);
        assert!(text.contains("// Keep this note"));
        let ast::Expr::ArrayExpression(instances) = pattern_initializer(&ast, &target).unwrap() else {
            panic!("Expected materialized instances");
        };
        assert_eq!(instances.elements.len(), 2);
        let ast::Expr::ArrayExpression(originals) = &instances.elements[0] else {
            panic!("Expected original elements");
        };
        assert_eq!(originals.elements[0].ident_name(), Some("first"));
        let ast::Expr::ArrayExpression(copies) = &instances.elements[1] else {
            panic!("Expected copied elements");
        };
        assert!(matches!(&copies.elements[0], ast::Expr::CallExpressionKw(call) if call.callee.name.name == "line"));
        assert!(text.contains("other = 42"));
    }

    #[test]
    fn expression_statement_initializer_uses_range_without_a_path() {
        let mut ast = parse("pattern([first], guide = guide, count = 3)\n");
        let ast::BodyItem::ExpressionStatement(statement) = &ast.body[0] else {
            panic!("Expected an expression statement");
        };
        let target = SourceRef::new(SourceRange::from(&statement.expression), None);
        assert!(matches!(
            pattern_initializer(&ast, &target).unwrap(),
            ast::Expr::CallExpressionKw(_)
        ));
        replace_pattern_initializer(&mut ast, &target, initializer(&parse("value = [[first]]"), 0).clone()).unwrap();
        assert!(ast.recast_top(&Default::default(), 0).contains("[[first]]"));
    }

    #[test]
    fn staged_array_replacements_retain_both_pattern_source_identities_before_reparse() {
        let mut ast = parse(
            "profile = sketch(on = XY) {\n  a = pattern([first], guide = guide, count = 3)\n  b = pattern([second], guide = guide, count = 4)\n}\n",
        );
        let ast::Expr::SketchBlock(block) = initializer(&ast, 0) else {
            panic!("Expected a sketch");
        };
        let sources = block
            .body
            .items
            .iter()
            .map(|item| {
                let ast::BodyItem::VariableDeclaration(declaration) = item else {
                    panic!("Expected a pattern declaration");
                };
                source(&declaration.declaration.init)
            })
            .collect::<Vec<_>>();
        let replacement = initializer(&parse("value = [[first], [line(start = [0, 0], end = [1, 0])]]"), 0).clone();
        for target in &sources {
            replace_pattern_initializer(&mut ast, target, replacement.clone()).unwrap();
            let current = pattern_initializer(&ast, target).unwrap();
            assert_eq!(source(&current), *target);
        }
        for target in &sources {
            assert!(matches!(
                pattern_initializer(&ast, target).unwrap(),
                ast::Expr::ArrayExpression(_)
            ));
        }
        let reparsed = parse(&ast.recast_top(&Default::default(), 0));
        for target in &sources {
            assert!(array_member_source(&reparsed, target, 1, 0).is_ok());
        }
    }

    #[test]
    fn nested_sketch_array_members_keep_reference_indices_when_deleted() {
        let mut ast = parse(
            "profile = sketch(on = XY) {\n  // Keep instances\n  instances = [[first], [line(start = [0, 0], end = [1, 0]), circle(center = [2, 0], start = [3, 0])]]\n}\n",
        );
        let ast::Expr::SketchBlock(block) = initializer(&ast, 0) else {
            panic!("Expected a sketch");
        };
        let ast::BodyItem::VariableDeclaration(declaration) = &block.body.items[0] else {
            panic!("Expected instances");
        };
        let generator = source(&declaration.declaration.init);
        let member = array_member_source(&ast, &generator, 1, 0).unwrap();
        let reference = array_member_reference(&ast, &member).unwrap();
        let mut reference_ast = parse("value = 0");
        let target = source(initializer(&reference_ast, 0));
        replace_pattern_initializer(&mut reference_ast, &target, reference).unwrap();
        assert_eq!(
            reference_ast.recast_top(&Default::default(), 0).trim(),
            "value = instances[1][0]"
        );
        assert!(ast.recast_top(&Default::default(), 0).contains("// Keep instances"));
        assert!(remove_array_member(&mut ast, &member).unwrap());
        let reparsed = parse(&ast.recast_top(&Default::default(), 0));
        let deleted = array_member_source(&reparsed, &generator, 1, 0).unwrap();
        assert!(array_member_reference(&reparsed, &deleted).is_none());
        let retained = array_member_source(&reparsed, &generator, 1, 1).unwrap();
        assert!(array_member_reference(&reparsed, &retained).is_some());
        let ast::Expr::ArrayExpression(instances) = pattern_initializer(&reparsed, &generator).unwrap() else {
            panic!("Expected an instances array");
        };
        let ast::Expr::ArrayExpression(elements) = &instances.elements[1] else {
            panic!("Expected an instance row");
        };
        assert!(matches!(&elements.elements[0], ast::Expr::ArrayExpression(array) if array.elements.is_empty()));
        assert_eq!(elements.elements.len(), 2);
    }

    #[test]
    fn ordinary_constructor_is_not_an_array_member() {
        let mut ast = parse("first = line(start = [0, 0], end = [1, 0])");
        let target = source(initializer(&ast, 0));
        assert!(array_member_reference(&ast, &target).is_none());
        assert!(!remove_array_member(&mut ast, &target).unwrap());
        assert!(array_member_source(&ast, &target, 0, 0).is_err());
        let missing = SourceRef::new(SourceRange::default(), None);
        assert!(replace_pattern_initializer(&mut ast, &missing, deleted_slot()).is_err());
    }

    #[test]
    fn alias_removal_stays_inside_the_selected_sketch_and_array_initializers() {
        let mut ast = parse(
            "profile = sketch(on = XY) {\n  instances = [[first], [first, second]]\n  coincident([first, second])\n}\nother = sketch(on = XY) {\n  instances = [[first]]\n}\n",
        );
        let sketch_source = source(initializer(&ast, 0));
        remove_array_member_aliases(&mut ast, &sketch_source, "first").unwrap();
        let ast = parse(&ast.recast_top(&Default::default(), 0));
        let ast::Expr::SketchBlock(block) = initializer(&ast, 0) else {
            panic!("Expected a sketch");
        };
        let ast::BodyItem::VariableDeclaration(declaration) = &block.body.items[0] else {
            panic!("Expected instances");
        };
        let ast::Expr::ArrayExpression(instances) = &declaration.declaration.init else {
            panic!("Expected an array");
        };
        let ast::Expr::ArrayExpression(elements) = &instances.elements[1] else {
            panic!("Expected an instance row");
        };
        assert!(matches!(&elements.elements[0], ast::Expr::ArrayExpression(array) if array.elements.is_empty()));
        assert_eq!(elements.elements[1].ident_name(), Some("second"));
        let ast::BodyItem::ExpressionStatement(statement) = &block.body.items[1] else {
            panic!("Expected the coincident statement");
        };
        let ast::Expr::CallExpressionKw(call) = &statement.expression else {
            panic!("Expected a call");
        };
        let Some(ast::Expr::ArrayExpression(arguments)) = &call.unlabeled else {
            panic!("Expected coincidence arguments");
        };
        assert_eq!(arguments.elements[0].ident_name(), Some("first"));
        let ast::Expr::SketchBlock(other) = initializer(&ast, 1) else {
            panic!("Expected the other sketch");
        };
        let ast::BodyItem::VariableDeclaration(declaration) = &other.body.items[0] else {
            panic!("Expected the other instances");
        };
        let ast::Expr::ArrayExpression(instances) = &declaration.declaration.init else {
            panic!("Expected the other array");
        };
        let ast::Expr::ArrayExpression(elements) = &instances.elements[0] else {
            panic!("Expected the other instance row");
        };
        assert_eq!(elements.elements[0].ident_name(), Some("first"));
    }
}
