use std::sync::Arc;

use super::*;
use crate::walk::Node;

/// A new default-plane sketch has no equations or geometry yet. Its draft
/// objects live only until the editor builds the final source on the engine.
pub(super) fn append_empty_sketch(
    outcome: &mut ExecOutcome,
    program: &Program,
    args: SketchCtor,
) -> Result<SketchSolveInput, KclError> {
    let invalid = || KclError::refactor("Expected an empty sketch on a default plane.".to_owned());
    let Some(ast::BodyItem::VariableDeclaration(decl)) = program.ast.body.last() else {
        return Err(invalid());
    };
    let ast::Expr::CallExpressionKw(call) = &decl.declaration.init else {
        return Err(invalid());
    };
    let on = call.arguments.first().ok_or_else(invalid)?;
    let plane = ObjectId(outcome.scene_objects.len());
    let reference = AstNodeRef::from(&on.arg);
    outcome.scene_objects.push(Object {
        id: plane,
        kind: ObjectKind::Plane(args.on.clone()),
        label: Default::default(),
        comments: Default::default(),
        artifact_id: ArtifactId::new(Uuid::new_v4()),
        source: SourceRef::new(reference.range, reference.node_path),
    });
    outcome.scene_objects.push(Object {
        id: ObjectId(plane.0 + 1),
        kind: ObjectKind::Sketch(kcl_api::Sketch {
            args,
            plane,
            segments: Vec::new(),
            constraints: Vec::new(),
        }),
        label: decl.name().to_owned(),
        comments: Default::default(),
        artifact_id: ArtifactId::new(Uuid::new_v4()),
        source: SourceRef::new(call.as_ref().into(), call.node_path.clone()),
    });
    outcome.named_views = None;
    Ok(SketchSolveInput::empty(program.meta_settings()?.unwrap_or_default()))
}

/// Stage a complete edit. A parse error or an unsolvable constraint must leave
/// the source, the displayed sketch and the next drag in the same state.
pub(super) struct Edit {
    graph: SceneGraph,
    prepared: PreparedPointDrag,
    added: Vec<ObjectId>,
}

impl FrontendState {
    pub(super) async fn remote_edit(&self, ctx: &ExecutorContext, sketch: ObjectId) -> Option<Edit> {
        let prepared = ctx.cache.prepared_drag().await?;
        (prepared.from_remote && prepared.sketch == sketch).then(|| Edit {
            graph: self.scene_graph.clone(),
            prepared: (*prepared).clone(),
            added: Vec::new(),
        })
    }

    pub(super) async fn edit_remote_segments(
        &mut self,
        ctx: &ExecutorContext,
        sketch: ObjectId,
        segments: Vec<ExistingSegmentCtor>,
        options: EditSegmentsOptions,
    ) -> ExecResult<(SourceDelta, SceneGraphDelta)> {
        if let [
            ExistingSegmentCtor {
                id,
                ctor: SegmentCtor::ControlPointSpline(ctor),
            },
        ] = segments.as_slice()
            && let Some(ObjectKind::Segment {
                segment: Segment::ControlPointSpline(old),
            }) = self.scene_graph.objects.get(id.0).map(|o| &o.kind)
            && old.controls.len() != ctor.points.len()
            && let Some(mut edit) = self.remote_edit(ctx, sketch).await
        {
            let mut removed: AhashIndexSet<_> = old.controls.iter().skip(ctor.points.len()).copied().collect();
            for object in &self.scene_graph.objects {
                if let ObjectKind::Segment {
                    segment: Segment::Line(edge),
                } = &object.kind
                    && edge.owner == Some(*id)
                    && (removed.contains(&edge.start) || removed.contains(&edge.end))
                {
                    removed.insert(object.id);
                }
            }
            if !self
                .find_referenced_constraints(sketch, &removed)
                .map_err(KclErrorWithOutputs::no_outputs)?
                .is_empty()
            {
                return Err(KclErrorWithOutputs::no_outputs(KclError::refactor(
                    "Remove constraints on deleted spline controls first.".to_owned(),
                )));
            }
            let mut ast = self.program.ast.clone();
            self.edit_control_point_spline(&mut ast, sketch, *id, ctor.clone())
                .map_err(KclErrorWithOutputs::no_outputs)?;
            let program =
                parse_frontend_mutation_source(&source_from_ast(&ast), "Invalid spline", "No AST for edited spline")?;
            direct_geometry::resize_spline(&mut edit.graph, &mut edit.prepared, *id, ctor.clone(), &program)
                .map_err(KclErrorWithOutputs::no_outputs)?;
            let (source, mut delta) = edit
                .commit(self, ctx, &program.ast, options.commit_solved_initial_guesses)
                .await?;
            delta.invalidates_ids = true;
            return Ok((source, delta));
        }
        self.commit_point_drag(ctx, sketch, segments, options).await
    }
}

pub(super) fn update_properties(
    ast: &mut ast::Node<ast::Program>,
    graph: &mut SceneGraph,
    edits: &[ExistingSegmentCtor],
) -> Result<(), KclError> {
    for edit in edits {
        let object = graph
            .objects
            .get_mut(edit.id.0)
            .ok_or_else(|| KclError::refactor(format!("Missing edited segment: {:?}", edit.id)))?;
        let ObjectKind::Segment { segment } = &mut object.kind else {
            continue;
        };
        let mut direction = None;
        let (flag, ctor, construction) = match (segment, &edit.ctor) {
            (Segment::Line(line), SegmentCtor::Line(c)) => (&mut line.construction, &mut line.ctor, c.construction),
            (Segment::Arc(arc), SegmentCtor::Arc(c)) => {
                if let Some(d) = c.direction
                    && d != arc.direction
                {
                    direction = Some(d);
                    arc.direction = d;
                    if let SegmentCtor::Arc(ctor) = &mut arc.ctor {
                        ctor.direction = direction;
                    }
                }
                (&mut arc.construction, &mut arc.ctor, c.construction)
            }
            (Segment::Circle(circle), SegmentCtor::Circle(c)) => {
                (&mut circle.construction, &mut circle.ctor, c.construction)
            }
            (Segment::ControlPointSpline(spline), SegmentCtor::ControlPointSpline(c)) => {
                (&mut spline.construction, &mut spline.ctor, c.construction)
            }
            _ => continue,
        };
        let construction = construction.filter(|value| value != flag);
        if let Some(value) = construction {
            *flag = value;
            match ctor {
                SegmentCtor::Line(c) => c.construction = construction,
                SegmentCtor::Arc(c) => c.construction = construction,
                SegmentCtor::Circle(c) => c.construction = construction,
                SegmentCtor::ControlPointSpline(c) => c.construction = construction,
                SegmentCtor::Point(_) => {}
            }
        }
        if construction.is_some() || direction.is_some() {
            mutate_ast_node_by_source_ref(
                ast,
                &object.source,
                AstMutateCommand::EditSegmentProperties {
                    construction,
                    direction,
                },
            )?;
        }
    }
    Ok(())
}

// Subsequent tools build their edits from the constructor as well as the
// displayed points. Keep named expressions and fixed coordinates intact.
pub(super) fn sync_constructors(graph: &mut SceneGraph, sketch: ObjectId) {
    let ObjectKind::Sketch(block) = &graph.objects[sketch.0].kind else {
        return;
    };
    let ids = block.segments.clone();
    let positions: HashMap<_, _> = ids
        .iter()
        .filter_map(|id| {
            let ObjectKind::Segment {
                segment: Segment::Point(p),
            } = &graph.objects[id.0].kind
            else {
                return None;
            };
            Some((*id, p.position.clone()))
        })
        .collect();
    let sync = |id, coords: &mut Point2d<Expr>| {
        if let Some(p) = positions.get(&id) {
            if let Expr::Var(x) = &mut coords.x {
                *x = p.x;
            }
            if let Expr::Var(y) = &mut coords.y {
                *y = p.y;
            }
        }
    };
    for id in ids {
        let ObjectKind::Segment { segment } = &mut graph.objects[id.0].kind else {
            continue;
        };
        match segment {
            Segment::Point(p) => {
                if let Some(c) = &mut p.ctor {
                    sync(id, &mut c.position);
                }
            }
            Segment::Line(line) => {
                if let SegmentCtor::Line(c) = &mut line.ctor {
                    sync(line.start, &mut c.start);
                    sync(line.end, &mut c.end);
                }
            }
            Segment::Arc(arc) => {
                if let SegmentCtor::Arc(c) = &mut arc.ctor {
                    sync(arc.start, &mut c.start);
                    sync(arc.end, &mut c.end);
                    sync(arc.center, &mut c.center);
                }
            }
            Segment::Circle(circle) => {
                if let SegmentCtor::Circle(c) = &mut circle.ctor {
                    sync(circle.start, &mut c.start);
                    sync(circle.center, &mut c.center);
                }
            }
            Segment::ControlPointSpline(spline) => {
                if let SegmentCtor::ControlPointSpline(c) = &mut spline.ctor {
                    for (&id, point) in spline.controls.iter().zip(&mut c.points) {
                        sync(id, point);
                    }
                }
            }
        }
    }
}

impl Edit {
    pub(super) async fn trim(
        mut self,
        state: &mut FrontendState,
        ctx: &ExecutorContext,
        segments: Vec<ExistingSegmentCtor>,
        add: Vec<Constraint>,
        delete: Vec<ObjectId>,
    ) -> ExecResult<(SourceDelta, SceneGraphDelta)> {
        let sketch = self.prepared.sketch;
        let mut ast = state.program.ast.clone();
        let delete = delete.into_iter().collect::<AhashIndexSet<_>>();
        for &id in &delete {
            state
                .delete_constraint(&mut ast, sketch, id)
                .map_err(KclErrorWithOutputs::no_outputs)?;
        }
        self.delete(state, &delete, &AhashIndexSet::default())
            .map_err(KclErrorWithOutputs::no_outputs)?;
        update_properties(&mut ast, &mut self.graph, &segments).map_err(KclErrorWithOutputs::no_outputs)?;
        for constraint in add {
            state
                .add_constraint_to_ast(sketch, constraint.clone(), &mut ast)
                .await
                .map_err(KclErrorWithOutputs::no_outputs)?;
            self.add_constraint(constraint)
                .map_err(KclErrorWithOutputs::no_outputs)?;
        }
        let anchors: Vec<_> = segments.iter().map(|edit| edit.id).collect();
        let solved = state
            .solve_edits(&self.prepared.input, &segments, &anchors, &[])
            .ok_or_else(|| {
                KclErrorWithOutputs::no_outputs(KclError::refactor("Could not solve the trimmed sketch.".to_owned()))
            })?;
        self.prepared.input.update_guesses(&solved);
        self.commit(state, ctx, &ast, true).await
    }

    pub(super) fn add_segment(
        &mut self,
        ctor: SegmentCtor,
        source: &AstNodeRef,
        program: &Program,
    ) -> Result<(), KclError> {
        self.added = direct_geometry::append_segment(&mut self.graph, &mut self.prepared, ctor, source, program)?;
        Ok(())
    }

    pub(super) fn add_constraint(&mut self, constraint: Constraint) -> Result<(), KclError> {
        // The source builder emits one fixed() statement for each selected point.
        if let Constraint::Fixed(fixed) = constraint {
            for point in fixed.points {
                self.append_constraint(Constraint::Fixed(kcl_api::Fixed { points: vec![point] }))?;
            }
            return Ok(());
        }
        self.append_constraint(constraint)
    }

    fn append_constraint(&mut self, mut constraint: Constraint) -> Result<(), KclError> {
        let id = ObjectId(self.graph.objects.len());
        if let Some((number, source)) = dimension(&mut constraint) {
            source.expr = format_number_literal(number.value, number.units, None)
                .map_err(|err| KclError::refactor(err.to_string()))?;
            source.is_literal = true;
        }
        set_equations(&self.graph, &mut self.prepared.input, id, &constraint)?;
        let ObjectKind::Sketch(block) = &mut self.graph.objects[self.prepared.sketch.0].kind else {
            return Err(KclError::refactor("Missing sketch for constraint.".to_owned()));
        };
        block.constraints.push(id);
        self.graph.objects.push(Object {
            id,
            kind: ObjectKind::Constraint { constraint },
            label: Default::default(),
            comments: Default::default(),
            artifact_id: ArtifactId::new(Uuid::new_v4()),
            source: SourceRef::new(SourceRange::default(), None),
        });
        self.added.push(id);
        Ok(())
    }

    pub(super) fn replace_constraint(&mut self, id: ObjectId, constraint: Constraint) -> Result<(), KclError> {
        set_equations(&self.graph, &mut self.prepared.input, id, &constraint)?;
        self.graph.objects[id.0].kind = ObjectKind::Constraint { constraint };
        Ok(())
    }

    pub(super) fn set_dimension(&mut self, id: ObjectId, expr: &ast::BinaryPart, text: &str) -> Result<(), KclError> {
        let ObjectKind::Constraint { mut constraint } = self.graph.objects[id.0].kind.clone() else {
            return Err(KclError::refactor("Expected a dimensional constraint.".to_owned()));
        };
        let Some((value, source)) = dimension(&mut constraint) else {
            return Err(KclError::refactor("This constraint has no value.".to_owned()));
        };
        let (part, sign) = match expr {
            ast::BinaryPart::UnaryExpression(unary) if unary.operator == ast::UnaryOperator::Neg => {
                (&unary.argument, -1.0)
            }
            other => (other, 1.0),
        };
        let invalid =
            || KclError::refactor("Use a number or an existing numeric variable for this dimension.".to_owned());
        *value = match part {
            ast::BinaryPart::Literal(literal) => {
                let ast::LiteralValue::Number { value, suffix } = literal.value else {
                    return Err(invalid());
                };
                Number {
                    value: sign * value,
                    units: suffix,
                }
            }
            ast::BinaryPart::Name(name) if name.path.is_empty() => {
                let mut number = cached_number(&self.prepared.outcome, &name.name.name).ok_or_else(invalid)?;
                number.value *= sign;
                number
            }
            _ => return Err(invalid()),
        };
        source.expr = text.trim().to_owned();
        source.is_literal = matches!(part, ast::BinaryPart::Literal(_));
        self.replace_constraint(id, constraint)
    }

    pub(super) fn delete(
        &mut self,
        state: &FrontendState,
        constraints: &AhashIndexSet<ObjectId>,
        segments: &AhashIndexSet<ObjectId>,
    ) -> Result<(), KclError> {
        let sketch = self.prepared.sketch;
        let mut deleted = constraints.clone();
        deleted.extend(segments.iter().copied());
        for object in &self.graph.objects {
            if let ObjectKind::Segment {
                segment: Segment::Line(line),
            } = &object.kind
                && line.owner.is_some_and(|id| segments.contains(&id))
            {
                deleted.insert(object.id);
            }
        }
        for &(id, _) in self.prepared.input.point_variables() {
            if state.segment_will_be_deleted(id, segments) {
                deleted.insert(id);
            }
        }
        for id in state.find_referenced_constraints(sketch, segments)? {
            if deleted.contains(&id) {
                continue;
            }
            let ObjectKind::Constraint { mut constraint } = self.graph.objects[id.0].kind.clone() else {
                continue;
            };
            match &mut constraint {
                Constraint::Coincident(Coincident { segments: points })
                | Constraint::Horizontal(Horizontal::Points { points })
                | Constraint::Vertical(Vertical::Points { points }) => {
                    *points = state.remaining_constraint_segments(points, segments)
                }
                Constraint::EqualRadius(EqualRadius { input: lines })
                | Constraint::LinesEqualLength(LinesEqualLength { lines })
                | Constraint::Parallel(Parallel { lines }) => lines.retain(|id| !deleted.contains(id)),
                _ => continue,
            }
            self.replace_constraint(id, constraint)?;
        }
        for &id in &deleted {
            remove_equations(&self.graph, &mut self.prepared.input, id)?;
            self.graph.objects[id.0].kind = ObjectKind::Nil;
        }
        let ObjectKind::Sketch(block) = &mut self.graph.objects[sketch.0].kind else {
            return Err(KclError::refactor("Missing sketch during deletion.".to_owned()));
        };
        block.constraints.retain(|id| !deleted.contains(id));
        block.segments.retain(|id| !deleted.contains(id));
        forget_points(&mut self.prepared.input, &deleted);
        Ok(())
    }

    pub(super) async fn commit(
        mut self,
        state: &mut FrontendState,
        ctx: &ExecutorContext,
        ast: &ast::Node<ast::Program>,
        write_back: bool,
    ) -> ExecResult<(SourceDelta, SceneGraphDelta)> {
        let input = &mut self.prepared.input;
        let (solution, analysis) = input.solve(true).map_err(|failure| {
            KclErrorWithOutputs::no_outputs(KclError::refactor(format!(
                "Could not solve the sketch: {}",
                failure.error
            )))
        })?;
        if !solution.converged() || solution.final_values().iter().any(|value| !value.is_finite()) {
            return Err(KclErrorWithOutputs::no_outputs(KclError::refactor(
                "The sketch constraints could not be satisfied.".to_owned(),
            )));
        }
        if let Some(analysis) = analysis {
            for (id, axes) in input.point_variables() {
                if let ObjectKind::Segment {
                    segment: Segment::Point(point),
                } = &mut self.graph.objects[id.0].kind
                {
                    let free = axes
                        .iter()
                        .flatten()
                        .any(|id| analysis.num_constraints == 0 || analysis.underconstrained.contains(id));
                    point.freedom = if free { Freedom::Free } else { Freedom::Fixed };
                }
            }
        }
        let solved = input
            .initial_guesses
            .iter()
            .map(|(id, _)| *id)
            .zip(solution.final_values().iter().copied())
            .collect();
        input.update_guesses(&solved);
        let mut pose = PointDragPose {
            prepared: Arc::new(self.prepared),
            solved,
        };
        FrontendState::apply_drag_pose(&mut self.graph, &pose).ok_or_else(|| {
            KclErrorWithOutputs::no_outputs(KclError::refactor(
                "Could not update the edited sketch points.".to_owned(),
            ))
        })?;
        let ast = if write_back {
            state.apply_solutions(ast.clone(), &pose)?
        } else {
            ast.clone()
        };
        let text = source_from_ast(&ast);
        let program = parse_frontend_mutation_source(&text, "Error parsing edited sketch", "No AST for edited sketch")?;
        let prepared = Arc::make_mut(&mut pose.prepared);
        rebind_sources(&mut self.graph, prepared, &ast, &program.ast, &self.added)
            .map_err(KclErrorWithOutputs::no_outputs)?;
        let outcome = prepared.outcome.clone();
        state.scene_graph = self.graph;
        state.program = program;
        ctx.cache.write_prepared_drag(Some(pose.prepared)).await;
        Ok((
            SourceDelta { text },
            SceneGraphDelta::new(state.scene_graph_for_ui(), self.added, false, outcome),
        ))
    }
}

pub(super) fn forget_points(input: &mut SketchSolveInput, removed: &AhashIndexSet<ObjectId>) {
    let mut variables = HashSet::new();
    input.point_variables.retain(|(point, axes)| {
        if removed.contains(point) {
            variables.extend(axes.iter().flatten().copied());
            return false;
        }
        true
    });
    for (_, axes) in &input.point_variables {
        for var in axes.iter().flatten() {
            variables.remove(var);
        }
    }
    input.variable_sources.retain(|(id, _, _)| !variables.contains(id));
    prune_guesses(input);
}

// Repeated edits to a dimension can allocate hidden points. Reclaim unused
// trailing variables without renumbering IDs still referenced by equations.
fn prune_guesses(input: &mut SketchSolveInput) {
    let mut used = Vec::new();
    for request in &input.constraints {
        request.constraint().extend_dependent_variable_ids(&mut used);
    }
    let last = used
        .into_iter()
        .chain(
            input
                .point_variables
                .iter()
                .flat_map(|(_, axes)| axes.iter().flatten().copied()),
        )
        .chain(input.variable_sources.iter().map(|(id, _, _)| *id))
        .max();
    input.initial_guesses.truncate(last.map_or(0, |id| id as usize + 1));
}

pub(super) fn set_equations(
    graph: &SceneGraph,
    input: &mut SketchSolveInput,
    id: ObjectId,
    constraint: &Constraint,
) -> Result<(), KclError> {
    if graph.objects.get(id.0).is_some() {
        remove_equations(graph, input, id)?;
        prune_guesses(input);
    }
    let equations = direct_constraints::equations(graph, input, constraint)?;
    let start = input.constraints.len();
    input
        .constraints
        .extend(equations.into_iter().map(ezpz::ConstraintRequest::highest_priority));
    input.equation_ranges.insert(id, start..input.constraints.len());
    Ok(())
}

fn remove_equations(graph: &SceneGraph, input: &mut SketchSolveInput, id: ObjectId) -> Result<(), KclError> {
    let Some(range) = input.equation_ranges.shift_remove(&id) else {
        if matches!(
            graph.objects.get(id.0).map(|obj| &obj.kind),
            Some(ObjectKind::Constraint { .. })
        ) {
            return Err(KclError::refactor(
                "Could not isolate this constraint's equations.".to_owned(),
            ));
        }
        return Ok(());
    };
    for other in input.equation_ranges.values_mut() {
        if other.start >= range.end {
            other.start -= range.len();
            other.end -= range.len();
        }
    }
    input.constraints.drain(range);
    Ok(())
}

pub(super) fn cached_number(outcome: &ExecOutcome, name: &str) -> Option<Number> {
    let KclValueView::Number { value, ty } = outcome.variables.get(name)? else {
        return None;
    };
    Some(Number {
        value: *value,
        units: (*ty).try_into().ok()?,
    })
}

fn dimension(constraint: &mut Constraint) -> Option<(&mut Number, &mut kcl_api::ConstraintSource)> {
    Some(match constraint {
        Constraint::Distance(d) | Constraint::HorizontalDistance(d) | Constraint::VerticalDistance(d) => {
            (&mut d.distance, &mut d.source)
        }
        Constraint::Radius(r) => (&mut r.radius, &mut r.source),
        Constraint::Diameter(d) => (&mut d.diameter, &mut d.source),
        Constraint::Angle(a) => (&mut a.angle, &mut a.source),
        _ => return None,
    })
}

fn sketch_call<'a>(
    ast: &'a ast::Node<ast::Program>,
    target: &AstNodeRef,
) -> Result<&'a ast::Node<CallExpressionKw>, KclError> {
    let mut pending = vec![Node::from(ast)];
    while let Some(node) = pending.pop() {
        if let Node::CallExpressionKw(call) = node
            && call.sketch_block().is_some()
        {
            if target.node_path.as_ref().map_or_else(
                || SourceRange::from(call).start() == target.range.start(),
                |p| call.node_path.as_ref() == Some(p),
            ) {
                return Ok(call);
            }
            continue;
        }
        pending.extend(node.children());
    }
    Err(KclError::refactor("Could not locate the edited sketch.".to_owned()))
}

// Naming an anonymous line wraps its call in a declaration. Deleting a statement
// shifts later indices. The edited tree still has the old paths on surviving
// calls and variables, while its reparsed copy has their new paths.
fn rebind_sources(
    graph: &mut SceneGraph,
    prepared: &mut PreparedPointDrag,
    before: &ast::Node<ast::Program>,
    after: &ast::Node<ast::Program>,
    added: &[ObjectId],
) -> Result<(), KclError> {
    let target = sketch_block_ref_from_id(graph, prepared.sketch)?;
    let old = sketch_call(before, &target)?;
    let new = sketch_call(after, &target)?;
    let mut paths = HashMap::new();
    let mut stack = vec![(Node::CallExpressionKw(old), Node::CallExpressionKw(new))];
    while let Some((a, b)) = stack.pop() {
        if let Ok(Some(path)) = Option::<ast::NodePath>::try_from(&a)
            && let Ok(range) = SourceRange::try_from(&b)
            && let Ok(node_path) = Option::<ast::NodePath>::try_from(&b)
        {
            paths.insert(path, AstNodeRef { range, node_path });
        }
        stack.extend(a.children().into_iter().zip(b.children()));
    }
    let update = |range: &mut SourceRange, path: &mut Option<ast::NodePath>| {
        if let Some(next) = path.as_ref().and_then(|p| paths.get(p)) {
            *range = next.range;
            path.clone_from(&next.node_path);
        }
    };
    for (_, range, path) in &mut prepared.input.variable_sources {
        update(range, path);
    }
    for object in &mut graph.objects {
        if let SourceRef::Simple { range, node_path } = &mut object.source {
            update(range, node_path);
        }
    }
    let Some(block) = new.sketch_block() else {
        return Err(KclError::refactor("Expected the edited sketch body.".to_owned()));
    };
    for (id, item) in added.iter().rev().zip(block.items.iter().rev()) {
        let object = &mut graph.objects[id.0];
        if matches!(object.kind, ObjectKind::Constraint { .. }) {
            let ast::BodyItem::ExpressionStatement(stmt) = item else {
                return Err(KclError::refactor("Could not locate the new constraint.".to_owned()));
            };
            let reference = AstNodeRef::from(&stmt.expression);
            object.source = SourceRef::new(reference.range, reference.node_path);
        }
    }
    Ok(())
}
