use super::*;
use crate::walk::Node;

/// Add the same point objects and solver bindings as the newly inserted sketch call.
pub(super) fn append_segment(
    graph: &mut SceneGraph,
    prepared: &mut PreparedPointDrag,
    ctor: SegmentCtor,
    source: &AstNodeRef,
    program: &Program,
) -> Result<Vec<ObjectId>, KclError> {
    let sketch = prepared.sketch;
    let input = &mut prepared.input;
    let first = graph.objects.len();
    let Some(ObjectKind::Sketch(block)) = graph.objects.get_mut(sketch.0).map(|object| &mut object.kind) else {
        return Err(KclError::refactor(format!("Sketch not found: {sketch:?}")));
    };
    let call = segment_call(program, |call| SourceRange::from(call) == source.range)?;
    let first_equation = input.constraints.len();
    let curved = matches!(ctor, SegmentCtor::Arc(_) | SegmentCtor::Circle(_));
    let mut segments = Vec::with_capacity(4);
    let argument = |label: &str| array_argument(call, label);
    let mut point = |coords: &[ast::Expr], position: &mut Point2d<Expr>, owner: Option<ObjectId>| {
        let id = ObjectId(first + segments.len());
        let (segment, variables) = bind_point(input, &prepared.outcome, id, coords, position, owner, curved)?;
        segments.push(segment);
        Ok::<_, KclError>((id, variables))
    };

    // The endpoints precede their owner in both the scene and the tool's new object list.
    let owner = match ctor {
        SegmentCtor::Point(mut ctor) => {
            point(argument(POINT_AT_PARAM)?, &mut ctor.position, None)?;
            None
        }
        SegmentCtor::Line(mut ctor) => {
            let owner = Some(ObjectId(first + 2));
            let (start, _) = point(argument(LINE_START_PARAM)?, &mut ctor.start, owner)?;
            let (end, _) = point(argument(LINE_END_PARAM)?, &mut ctor.end, owner)?;
            Some(Segment::Line(kcl_api::Line {
                start,
                end,
                owner: None,
                construction: ctor.construction.unwrap_or_default(),
                ctor: SegmentCtor::Line(ctor),
                ctor_applicable: true,
            }))
        }
        SegmentCtor::Circle(mut ctor) => {
            let owner = Some(ObjectId(first + 2));
            let (start, _) = point(argument(CIRCLE_START_PARAM)?, &mut ctor.start, owner)?;
            let (center, _) = point(argument(CIRCLE_CENTER_PARAM)?, &mut ctor.center, owner)?;
            Some(Segment::Circle(kcl_api::Circle {
                start,
                center,
                construction: ctor.construction.unwrap_or_default(),
                ctor: SegmentCtor::Circle(ctor),
                ctor_applicable: true,
            }))
        }
        SegmentCtor::Arc(mut ctor) => {
            let owner = Some(ObjectId(first + 3));
            let (start, start_vars) = point(argument(ARC_START_PARAM)?, &mut ctor.start, owner)?;
            let (end, end_vars) = point(argument(ARC_END_PARAM)?, &mut ctor.end, owner)?;
            let (center, center_vars) = point(argument(ARC_CENTER_PARAM)?, &mut ctor.center, owner)?;
            let (Some(start_vars), Some(end_vars), Some(center_vars)) = (start_vars, end_vars, center_vars) else {
                return Err(KclError::refactor(
                    "Missing solver coordinates for the new arc.".to_owned(),
                ));
            };
            let direction = ctor.direction.unwrap_or_default();
            let arc = SolverArc::from_solver_points(center_vars, start_vars, end_vars, direction);
            input
                .constraints
                .push(ezpz::ConstraintRequest::highest_priority(arc.arc_constraint()));
            Some(Segment::Arc(kcl_api::Arc {
                start,
                end,
                center,
                direction,
                construction: ctor.construction.unwrap_or_default(),
                ctor: SegmentCtor::Arc(ctor),
                ctor_applicable: true,
            }))
        }
        SegmentCtor::ControlPointSpline(ctor) => return set_spline(graph, prepared, None, ctor, call),
    };
    if let Some(owner) = owner {
        let equations = first_equation..input.constraints.len();
        if !equations.is_empty() {
            input
                .equation_ranges
                .insert(ObjectId(first + segments.len()), equations);
        }
        segments.push(owner);
    }
    let ids: Vec<_> = (first..first + segments.len()).map(ObjectId).collect();
    block.segments.extend(ids.iter().copied());
    let source = SourceRef::new(call.into(), call.node_path.clone());
    for (&id, segment) in ids.iter().zip(segments) {
        graph.objects.push(segment_object(id, segment, &source));
    }
    Ok(ids)
}

fn segment_object(id: ObjectId, segment: Segment, source: &SourceRef) -> Object {
    Object {
        id,
        kind: ObjectKind::Segment { segment },
        label: Default::default(),
        comments: Default::default(),
        artifact_id: ArtifactId::new(Uuid::new_v4()),
        source: source.clone(),
    }
}

fn segment_call(
    program: &Program,
    matches: impl Fn(&ast::Node<CallExpressionKw>) -> bool,
) -> Result<&ast::Node<CallExpressionKw>, KclError> {
    let mut pending = vec![Node::from(&program.ast)];
    while let Some(node) = pending.pop() {
        if let Node::CallExpressionKw(call) = node
            && matches(call)
        {
            return Ok(call);
        }
        pending.extend(node.children());
    }
    Err(KclError::refactor(
        "Could not locate the sketch segment in the edited source.".to_owned(),
    ))
}

fn array_argument<'a>(call: &'a CallExpressionKw, label: &str) -> Result<&'a [ast::Expr], KclError> {
    let argument = call
        .arguments
        .iter()
        .find(|arg| arg.label.as_ref().is_some_and(|id| id.name == label));
    let Some(ast::Expr::ArrayExpression(coords)) = argument.map(|arg| &arg.arg) else {
        return Err(KclError::refactor(format!("Expected an array for {label}.")));
    };
    Ok(&coords.elements)
}

/// The caller checks for constraints on any controls or polygon edges being removed.
pub(super) fn resize_spline(
    graph: &mut SceneGraph,
    prepared: &mut PreparedPointDrag,
    id: ObjectId,
    ctor: ControlPointSplineCtor,
    program: &Program,
) -> Result<(), KclError> {
    let Some(SourceRef::Simple { range, node_path }) = graph.objects.get(id.0).map(|object| &object.source) else {
        return Err(KclError::refactor("Could not locate the spline source.".to_owned()));
    };
    let call = segment_call(program, |call| {
        call.callee.name.name == CONTROL_POINT_SPLINE_FN
            && match node_path {
                Some(path) => call.node_path.as_ref() == Some(path),
                None => SourceRange::from(call).start() == range.start(),
            }
    })?;
    set_spline(graph, prepared, Some(id), ctor, call)?;
    Ok(())
}

fn set_spline(
    graph: &mut SceneGraph,
    prepared: &mut PreparedPointDrag,
    existing: Option<ObjectId>,
    mut ctor: ControlPointSplineCtor,
    call: &ast::Node<CallExpressionKw>,
) -> Result<Vec<ObjectId>, KclError> {
    let sketch = prepared.sketch;
    let input = &mut prepared.input;
    let parsed = array_argument(call, CONTROL_POINT_SPLINE_POINTS_PARAM)?;
    let count = ctor.points.len();
    if count < 3 || count != parsed.len() {
        return Err(KclError::refactor(
            "Expected at least three matching spline controls.".to_owned(),
        ));
    }
    let first = graph.objects.len();
    let id = existing.unwrap_or(ObjectId(first + 2 * count - 1));
    let mut controls = Vec::new();
    let mut edges = Vec::new();
    if existing.is_some() {
        let ObjectKind::Segment {
            segment: Segment::ControlPointSpline(spline),
        } = &graph.objects[id.0].kind
        else {
            return Err(KclError::refactor("Expected a control point spline.".to_owned()));
        };
        controls.clone_from(&spline.controls);
        ctor.construction.get_or_insert(spline.construction);
        for object in &graph.objects {
            if let ObjectKind::Segment {
                segment: Segment::Line(line),
            } = &object.kind
                && line.owner == Some(id)
            {
                edges.push(object.id);
            }
        }
        if edges.len() + 1 != controls.len() {
            return Err(KclError::refactor("Missing a spline control polygon edge.".to_owned()));
        }
    }

    // Later constraints may follow the spline. Leave holes for removed children to keep their IDs stable.
    let removed: AhashIndexSet<_> = controls
        .iter()
        .skip(count)
        .chain(edges.iter().skip(count - 1))
        .copied()
        .collect();
    if !removed.is_empty() {
        for removed_id in &removed {
            graph.objects[removed_id.0].kind = ObjectKind::Nil;
        }
        direct::forget_points(input, &removed);
    }
    let mut next = first;
    let mut allocate = || {
        let id = ObjectId(next);
        next += 1;
        id
    };
    controls.resize_with(count, &mut allocate);
    edges.resize_with(count - 1, allocate);
    let source = SourceRef::new(call.into(), call.node_path.clone());
    let mut set = |child: ObjectId, segment: Segment| {
        if let Some(object) = graph.objects.get_mut(child.0) {
            object.source.clone_from(&source);
            match (&mut object.kind, segment) {
                (
                    ObjectKind::Segment {
                        segment: Segment::Point(point),
                    },
                    Segment::Point(new),
                ) => point.position = new.position,
                (kind, segment) => *kind = ObjectKind::Segment { segment },
            }
        } else {
            graph.objects.push(segment_object(child, segment, &source));
        }
    };

    for ((&control, coords), position) in controls.iter().zip(parsed).zip(&mut ctor.points) {
        let ast::Expr::ArrayExpression(coords) = coords else {
            return Err(KclError::refactor(
                "Expected a point for each spline control.".to_owned(),
            ));
        };
        let (point, _) = bind_point(
            input,
            &prepared.outcome,
            control,
            &coords.elements,
            position,
            Some(id),
            false,
        )?;
        set(control, point);
    }
    let construction = ctor.construction.unwrap_or_default();
    for (index, &edge) in edges.iter().enumerate() {
        set(
            edge,
            Segment::Line(kcl_api::Line {
                start: controls[index],
                end: controls[index + 1],
                owner: Some(id),
                ctor: SegmentCtor::Line(LineCtor {
                    start: ctor.points[index].clone(),
                    end: ctor.points[index + 1].clone(),
                    construction: Some(construction),
                }),
                ctor_applicable: false,
                construction,
            }),
        );
    }

    // The spline tool expects polygon edges first, even though the scene stores controls first.
    let mut new_objects = edges;
    new_objects.extend_from_slice(&controls);
    new_objects.push(id);
    set(
        id,
        Segment::ControlPointSpline(kcl_api::ControlPointSpline {
            controls,
            degree: if count == 3 { 2 } else { 3 },
            ctor: SegmentCtor::ControlPointSpline(ctor),
            ctor_applicable: true,
            construction,
        }),
    );
    let end = graph.objects.len();
    let Some(ObjectKind::Sketch(block)) = graph.objects.get_mut(sketch.0).map(|object| &mut object.kind) else {
        return Err(KclError::refactor(format!("Sketch not found: {sketch:?}")));
    };
    block.segments.retain(|id| !removed.contains(id));
    block.segments.extend((first..end).map(ObjectId));
    Ok(new_objects)
}

fn bind_point(
    input: &mut SketchSolveInput,
    outcome: &ExecOutcome,
    id: ObjectId,
    coords: &[ast::Expr],
    position: &mut Point2d<Expr>,
    owner: Option<ObjectId>,
    curved: bool,
) -> Result<(Segment, Option<DatumPoint>), KclError> {
    let [x_expr, y_expr] = coords else {
        return Err(KclError::refactor(
            "Expected two coordinates for a sketch point.".to_owned(),
        ));
    };
    let previous = input
        .point_variables
        .iter()
        .find_map(|&(point, axes)| (point == id).then_some(axes));
    let [old_x, old_y] = previous.unwrap_or_default();
    let (x, x_id) = bind_coordinate(input, outcome, &mut position.x, x_expr, curved, old_x)?;
    let (y, y_id) = bind_coordinate(input, outcome, &mut position.y, y_expr, curved, old_y)?;
    if let Some(axes) = previous {
        if axes != [x_id, y_id] {
            return Err(KclError::refactor(
                "Cannot change a spline control's variable bindings while resizing.".to_owned(),
            ));
        }
    } else {
        input.point_variables.push((id, [x_id, y_id]));
    }
    let freedom = match (&position.x, &position.y) {
        (Expr::Number(_), Expr::Number(_)) => Freedom::Fixed,
        _ => Freedom::Free,
    };
    let point = Segment::Point(kcl_api::Point {
        position: Point2d { x, y },
        ctor: owner.is_none().then(|| PointCtor {
            position: position.clone(),
        }),
        owner,
        freedom,
        constraints: Vec::new(),
    });
    Ok((point, x_id.zip(y_id).map(|(x, y)| DatumPoint::new_xy(x, y))))
}

fn bind_coordinate(
    input: &mut SketchSolveInput,
    outcome: &ExecOutcome,
    expr: &mut Expr,
    parsed: &ast::Expr,
    curved: bool,
    previous: Option<ezpz::Id>,
) -> Result<(Number, Option<ezpz::Id>), KclError> {
    // Recasting may round a coordinate. Seed the solver with the literal that was actually inserted.
    let invalid = || {
        KclError::refactor(
            "Expected a length, a numeric variable or a sketch variable for the new coordinate.".to_owned(),
        )
    };
    let (number, source) = match (expr, parsed) {
        (Expr::Variable(name), ast::Expr::Name(_)) => (direct::cached_number(outcome, name).ok_or_else(invalid)?, None),
        (Expr::Var(number), ast::Expr::SketchVar(var)) => {
            let literal = var.initial.as_ref().ok_or_else(invalid)?;
            *number = Number {
                value: literal.value,
                units: literal.suffix,
            };
            (*number, Some(AstNodeRef::from(var.as_ref())))
        }
        (Expr::Number(number), parsed) => {
            let (literal, sign) = match parsed {
                ast::Expr::Literal(literal) => (literal, 1.0),
                ast::Expr::UnaryExpression(unary) if unary.operator == ast::UnaryOperator::Neg => {
                    let ast::BinaryPart::Literal(literal) = &unary.argument else {
                        return Err(invalid());
                    };
                    (literal, -1.0)
                }
                _ => return Err(invalid()),
            };
            let ast::LiteralValue::Number { value, suffix } = literal.value else {
                return Err(invalid());
            };
            *number = Number {
                value: sign * value,
                units: suffix,
            };
            (*number, None)
        }
        _ => return Err(invalid()),
    };
    let value = number_value_in_default_length_units(number, input.units());
    if !value.is_finite() || (number.units != NumericSuffix::None && suffix_length_unit(number.units).is_none()) {
        return Err(invalid());
    }
    // Arc and circle equations need a solver ID even for a constant coordinate.
    if source.is_none() && !curved {
        return Ok((number, None));
    }
    if let Some(id) = previous {
        let Some((_, guess)) = input.initial_guesses.iter_mut().find(|(var, _)| *var == id) else {
            return Err(invalid());
        };
        let Some((_, range, path)) = input.variable_sources.iter_mut().find(|(var, _, _)| *var == id) else {
            return Err(invalid());
        };
        let source = source.ok_or_else(invalid)?;
        *guess = value;
        *range = source.range;
        *path = source.node_path;
        return Ok(((value, input.units()).into(), Some(id)));
    }
    let id = direct_constraints::push_variable(input, value)?;
    if let Some(source) = source {
        input.variable_sources.push((id, source.range, source.node_path));
    } else {
        input
            .constraints
            .push(ezpz::ConstraintRequest::highest_priority(ezpz::Constraint::Fixed(
                id, value,
            )));
    }
    Ok(((value, input.units()).into(), Some(id)))
}
