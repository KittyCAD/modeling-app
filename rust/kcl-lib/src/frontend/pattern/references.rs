use kcl_api::SourceRef;

use crate::KclError;
use crate::SourceRange;
use crate::parsing::ast::types as ast;
use crate::walk::Node as WalkNode;
use crate::walk::Visitable;

fn matches_source(expr: &ast::Expr, source: &SourceRef) -> bool {
    let (range, path) = match source {
        SourceRef::Simple { range, node_path } => (range, node_path.as_ref()),
        SourceRef::BackTrace { ranges } => {
            let [(range, path)] = ranges.as_slice() else {
                return false;
            };
            (range, path.as_ref())
        }
    };
    match path {
        Some(path) => expr.node_path() == Some(path),
        None => SourceRange::from(expr) == *range,
    }
}

pub(super) fn check_count_references(
    program: &ast::Node<ast::Program>,
    pattern_source: &SourceRef,
    sketch_source: &SourceRef,
    count: usize,
) -> Result<(), KclError> {
    let sketch_declaration = program
        .body
        .iter()
        .find_map(|item| match item {
            ast::BodyItem::VariableDeclaration(declaration)
                if matches_source(&declaration.declaration.init, sketch_source) =>
            {
                Some(declaration)
            }
            _ => None,
        })
        .ok_or_else(|| KclError::refactor("Could not find the pattern's sketch".to_owned()))?;
    let sketch_expr = &sketch_declaration.declaration.init;
    let ast::Expr::SketchBlock(sketch) = sketch_expr else {
        return Err(KclError::refactor("Expected the pattern's sketch block".to_owned()));
    };
    let pattern_name = sketch.body.items.iter().find_map(|item| match item {
        ast::BodyItem::VariableDeclaration(declaration)
            if matches_source(&declaration.declaration.init, pattern_source) =>
        {
            Some(declaration.name())
        }
        _ => None,
    });
    // An unnamed generator has no direct indexed array references to protect.
    let Some(pattern_name) = pattern_name else {
        return Ok(());
    };
    WalkNode::from(sketch_expr).visit(&IndexReferences {
        array: pattern_name,
        qualifier: None,
        sketch_scope: Some(SourceRange::from(sketch_expr)),
        count,
    })?;
    WalkNode::from(program).visit(&IndexReferences {
        array: pattern_name,
        qualifier: Some(sketch_declaration.name()),
        sketch_scope: None,
        count,
    })?;
    Ok(())
}

struct IndexReferences<'a> {
    array: &'a str,
    qualifier: Option<&'a str>,
    sketch_scope: Option<SourceRange>,
    count: usize,
}

impl IndexReferences<'_> {
    fn matches_array(&self, expr: &ast::Expr) -> bool {
        match self.qualifier {
            None => expr.ident_name() == Some(self.array),
            Some(qualifier) => matches!(expr, ast::Expr::MemberExpression(member)
                if !member.computed && member.object.ident_name() == Some(qualifier)
                    && member.property.ident_name() == Some(self.array)),
        }
    }
}

impl<'tree> crate::walk::Visitor<'tree> for &IndexReferences<'_> {
    type Error = KclError;

    fn visit_node(&self, node: WalkNode<'tree>) -> Result<bool, Self::Error> {
        if let WalkNode::SketchBlock(sketch) = node
            && self
                .sketch_scope
                .is_some_and(|scope| SourceRange::from(sketch) != scope)
        {
            return Ok(true);
        }
        if let WalkNode::MemberExpression(member) = node
            && member.computed
            && self.matches_array(&member.object)
        {
            let ast::Expr::Literal(literal) = &member.property else {
                return Err(KclError::refactor(
                    "Pattern count cannot shrink while KCL uses a dynamic instance index".to_owned(),
                ));
            };
            let ast::LiteralValue::Number { value, .. } = literal.value else {
                return Err(KclError::refactor(
                    "Pattern count cannot shrink while KCL uses a nonnumeric instance index".to_owned(),
                ));
            };
            if !value.is_finite() || value.fract() != 0.0 || value < 0.0 || value >= self.count as f64 {
                return Err(KclError::refactor(
                    "Pattern count would remove an instance referenced by KCL".to_owned(),
                ));
            }
        }
        for child in node.children() {
            if !child.visit(*self)? {
                return Ok(false);
            }
        }
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn check(local: &str, downstream: &str, count: usize) -> Result<(), KclError> {
        let code = format!(
            "profile = sketch(on = XY) {{\n instances = pattern([first], guide = guide, count = 5)\n {local}\n}}\n{downstream}\n"
        );
        let mut program = crate::parsing::top_level_parse(&code).unwrap();
        ast::fill_node_paths(&mut program);
        let ast::BodyItem::VariableDeclaration(declaration) = &program.body[0] else {
            panic!("Expected sketch declaration")
        };
        let sketch_expr = &declaration.declaration.init;
        let ast::Expr::SketchBlock(sketch) = sketch_expr else {
            panic!("Expected sketch block")
        };
        let ast::BodyItem::VariableDeclaration(pattern) = &sketch.body.items[0] else {
            panic!("Expected pattern declaration")
        };
        check_count_references(
            &program,
            &SourceRef::new(
                SourceRange::from(&pattern.declaration.init),
                pattern.declaration.init.node_path().cloned(),
            ),
            &SourceRef::new(SourceRange::from(sketch_expr), sketch_expr.node_path().cloned()),
            count,
        )
    }

    #[test]
    fn local_removed_instance_is_blocked_but_retained_and_original_instances_are_allowed() {
        assert!(check("coincident([instances[2][0].start, first.start])", "", 2).is_err());
        assert!(check("coincident([instances[1][0].start, instances[0][0].start])", "", 2).is_ok());
    }

    #[test]
    fn qualified_downstream_geometry_references_are_protected() {
        assert!(check("", "region(segments = [profile.instances[3][0]])", 3).is_err());
        assert!(check("", "region(segments = [profile.instances[2][0]])", 3).is_ok());
        assert!(
            check(
                "",
                "other = sketch(on = XY) {\n coincident([profile.instances[3][0].start, edge.start])\n}",
                3
            )
            .is_err()
        );
    }

    #[test]
    fn other_sketches_and_global_arrays_with_the_same_name_are_ignored() {
        assert!(check("", "instances = [1, 2]\nvalue = instances[9]\nother = sketch(on = XY) {\n instances = pattern([edge], guide = axis, count = 10)\n coincident([instances[9][0].start, edge.start])\n}\nregion(segments = [other.instances[9][0]])", 2).is_ok());
    }

    #[test]
    fn dynamic_local_and_qualified_instance_indices_are_blocked() {
        assert!(check("coincident([instances[index][0].start, first.start])", "", 3).is_err());
        assert!(check("", "region(segments = [profile.instances[index][0]])", 3).is_err());
        assert!(check("", "region(segments = [profile.instances[1 + 1][0]])", 3).is_err());
    }
}
