use std::collections::BTreeMap;

use super::*;

impl FrontendState {
    pub async fn mirror_segments(
        &mut self,
        ctx: &ExecutorContext,
        _version: Version,
        sketch: ObjectId,
        segment_ids: Vec<ObjectId>,
        axis: ObjectId,
    ) -> ExecResult<(SourceDelta, SceneGraphDelta)> {
        let result = self.prepare_mirror(sketch, segment_ids, axis);
        let (mut new_ast, sketch_block_ref) = result.map_err(KclErrorWithOutputs::no_outputs)?;
        let original_program = self.program.clone();
        let original_scene_graph = self.scene_graph.clone();
        let original_freedom = self.point_freedom_cache.clone();
        let result = self
            .execute_after_add_constraint(ctx, sketch, sketch_block_ref, &mut new_ast)
            .await;
        if result.is_err() {
            self.program = original_program;
            self.scene_graph = original_scene_graph;
            self.point_freedom_cache = original_freedom;
        }
        result
    }

    fn prepare_mirror(
        &mut self,
        sketch_id: ObjectId,
        segment_ids: Vec<ObjectId>,
        axis: ObjectId,
    ) -> Result<(ast::Node<ast::Program>, AstNodeRef), KclError> {
        let Some(Object {
            kind: ObjectKind::Sketch(sketch),
            ..
        }) = self.scene_graph.objects.get(sketch_id.0)
        else {
            return Err(KclError::refactor("Mirror requires a sketch".to_owned()));
        };
        let mut selected = segment_ids.into_iter().collect::<AhashIndexSet<_>>();
        if selected.is_empty() || selected.contains(&axis) {
            return Err(KclError::refactor(
                "Select elements and a separate mirror axis".to_owned(),
            ));
        }
        if !sketch.segments.contains(&axis) || selected.iter().any(|id| !sketch.segments.contains(id)) {
            return Err(KclError::refactor(
                "Mirror elements and axis must belong to the current sketch".to_owned(),
            ));
        }
        let selected_owners = selected.clone();
        selected.retain(|id| {
            let owner = match self.mirror_segment(*id) {
                Ok(Segment::Point(point)) => point.owner,
                Ok(Segment::Line(line)) => line.owner,
                _ => None,
            };
            !owner.is_some_and(|owner| selected_owners.contains(&owner))
        });
        let Segment::Line(axis_line) = self.mirror_segment(axis)?.clone() else {
            return Err(KclError::refactor("Mirror axis must be a line".to_owned()));
        };
        let axis_start = self.mirror_point_position(axis_line.start)?;
        let axis_end = self.mirror_point_position(axis_line.end)?;
        let dx = axis_end[0] - axis_start[0];
        let dy = axis_end[1] - axis_start[1];
        let length_squared = dx * dx + dy * dy;
        if !length_squared.is_finite() || length_squared <= f64::EPSILON {
            return Err(KclError::refactor("Mirror axis must have nonzero length".to_owned()));
        }
        let mut new_ast = self.program.ast.clone();
        let axis_expr = self.symmetric_axis_id_to_ast_reference(axis, &mut new_ast)?;
        let mut pairs = Vec::new();
        for segment_id in selected {
            let segment = self.mirror_segment(segment_id)?.clone();
            let original = self.mirror_segment_reference(segment_id, &mut new_ast)?;
            let reflected_point = |id| -> Result<ast::Expr, KclError> {
                let p = self.mirror_point_position(id)?;
                let t = ((p[0] - axis_start[0]) * dx + (p[1] - axis_start[1]) * dy) / length_squared;
                let units = self.default_length_unit().into();
                to_ast_point2d(&Point2d {
                    x: Expr::Var(Number {
                        value: 2.0 * (axis_start[0] + t * dx) - p[0],
                        units,
                    }),
                    y: Expr::Var(Number {
                        value: 2.0 * (axis_start[1] + t * dy) - p[1],
                        units,
                    }),
                })
                .map_err(|error| KclError::refactor(error.to_string()))
            };
            let (function, mut arguments, construction) = match segment {
                Segment::Point(_) => (POINT_FN, vec![(POINT_AT_PARAM, reflected_point(segment_id)?)], false),
                Segment::Line(line) => (
                    LINE_FN,
                    vec![
                        (LINE_START_PARAM, reflected_point(line.start)?),
                        (LINE_END_PARAM, reflected_point(line.end)?),
                    ],
                    line.construction,
                ),
                Segment::Arc(arc) => {
                    let mut arguments = vec![
                        (ARC_START_PARAM, reflected_point(arc.start)?),
                        (ARC_END_PARAM, reflected_point(arc.end)?),
                        (ARC_CENTER_PARAM, reflected_point(arc.center)?),
                    ];
                    if arc.direction == ArcDirection::Ccw {
                        arguments.push((
                            ARC_DIRECTION_PARAM,
                            ast::Expr::Name(BoxNode::new(ast::Name::new(ARC_DIRECTION_CW_NAME))),
                        ));
                    }
                    (ARC_FN, arguments, arc.construction)
                }
                Segment::Circle(circle) => (
                    CIRCLE_FN,
                    vec![
                        (CIRCLE_START_PARAM, reflected_point(circle.start)?),
                        (CIRCLE_CENTER_PARAM, reflected_point(circle.center)?),
                    ],
                    circle.construction,
                ),
                Segment::ControlPointSpline(spline) => (
                    CONTROL_POINT_SPLINE_FN,
                    vec![(
                        CONTROL_POINT_SPLINE_POINTS_PARAM,
                        mirror_array(
                            spline
                                .controls
                                .iter()
                                .copied()
                                .map(reflected_point)
                                .collect::<Result<Vec<_>, _>>()?,
                        ),
                    )],
                    spline.construction,
                ),
            };
            if construction {
                arguments.push((
                    CONSTRUCTION_PARAM,
                    ast::Expr::Literal(BoxNode::new(ast::Node::no_src(ast::Literal {
                        value: ast::LiteralValue::Bool(true),
                        raw: "true".to_owned(),
                        digest: None,
                    }))),
                ));
            }
            let expr = mirror_call(function, None, arguments);
            let (_, name) = self.mutate_ast(
                &mut new_ast,
                sketch_id,
                AstMutateCommand::AddSketchBlockVarDecl {
                    prefix: format!("{function}Mirror"),
                    expr,
                },
            )?;
            let AstMutateCommandReturn::Name(name) = name else {
                return Err(KclError::refactor("Could not name mirrored element".to_owned()));
            };
            pairs.push(mirror_array(vec![
                original,
                ast::Expr::Name(BoxNode::new(ast::Name::new(&name))),
            ]));
        }
        let (sketch_block_ref, _) = self.mutate_ast(
            &mut new_ast,
            sketch_id,
            AstMutateCommand::AddSketchBlockExprStmt {
                expr: mirror_call(
                    "mirror",
                    Some(mirror_array(pairs)),
                    vec![(SYMMETRIC_AXIS_PARAM, axis_expr)],
                ),
            },
        )?;
        Ok((new_ast, sketch_block_ref))
    }

    fn mirror_segment(&self, id: ObjectId) -> Result<&Segment, KclError> {
        match self.scene_graph.objects.get(id.0).map(|object| &object.kind) {
            Some(ObjectKind::Segment { segment }) => Ok(segment),
            _ => Err(KclError::refactor("Mirror requires sketch elements".to_owned())),
        }
    }

    fn mirror_point_position(&self, id: ObjectId) -> Result<[f64; 2], KclError> {
        let Segment::Point(point) = self.mirror_segment(id)? else {
            return Err(KclError::refactor("Mirror point not found".to_owned()));
        };
        Ok([
            number_value_in_default_length_units(point.position.x, self.default_length_unit()),
            number_value_in_default_length_units(point.position.y, self.default_length_unit()),
        ])
    }

    fn mirror_segment_reference(
        &self,
        id: ObjectId,
        new_ast: &mut ast::Node<ast::Program>,
    ) -> Result<ast::Expr, KclError> {
        if matches!(self.mirror_segment(id)?, Segment::Point(_)) {
            return self.point_id_to_ast_reference(id, new_ast);
        }
        let object = &self.scene_graph.objects[id.0];
        get_or_insert_ast_reference(new_ast, &object.source, "element", None)
    }

    pub(super) fn add_mirror_constraint(
        &mut self,
        sketch: ObjectId,
        mirror: kcl_api::Mirror,
        new_ast: &mut ast::Node<ast::Program>,
    ) -> Result<AstNodeRef, KclError> {
        let axis = self.symmetric_axis_id_to_ast_reference(mirror.axis, new_ast)?;
        let pairs = mirror
            .input
            .iter()
            .map(|pair| {
                Ok(mirror_array(
                    pair.iter()
                        .map(|id| self.mirror_segment_reference(*id, new_ast))
                        .collect::<Result<Vec<_>, KclError>>()?,
                ))
            })
            .collect::<Result<Vec<_>, KclError>>()?;
        self.mutate_ast(
            new_ast,
            sketch,
            AstMutateCommand::AddSketchBlockExprStmt {
                expr: mirror_call("mirror", Some(mirror_array(pairs)), vec![(SYMMETRIC_AXIS_PARAM, axis)]),
            },
        )
        .map(|(reference, _)| reference)
    }

    pub(super) fn break_mirrors(
        &mut self,
        new_ast: &mut ast::Node<ast::Program>,
        sketch: ObjectId,
        mirror_ids: &AhashIndexSet<ObjectId>,
        deleted: &AhashIndexSet<ObjectId>,
        deleted_constraints: &AhashIndexSet<ObjectId>,
    ) -> Result<(), KclError> {
        if mirror_ids.is_empty() {
            return Ok(());
        }
        let Some(Object {
            kind: ObjectKind::Sketch(sketch_object),
            ..
        }) = self.scene_graph.objects.get(sketch.0)
        else {
            return Err(KclError::refactor("Mirror sketch not found".to_owned()));
        };
        let mut before = MirrorPointGroups::default();
        let mut retained = MirrorPointGroups::default();
        let mut mappings = Vec::new();
        let mut affected = HashSet::new();
        let mut mirrors = Vec::new();
        let mut symmetric_pairs = HashSet::new();
        for id in &sketch_object.constraints {
            let Some(Object {
                kind: ObjectKind::Constraint { constraint },
                ..
            }) = self.scene_graph.objects.get(id.0)
            else {
                continue;
            };
            match constraint {
                Constraint::Coincident(coincident) if !deleted_constraints.contains(id) => {
                    let points = coincident
                        .segments
                        .iter()
                        .map(|segment| match segment {
                            ConstraintSegment::Origin(_) => Some(None),
                            ConstraintSegment::Segment(id)
                                if matches!(self.mirror_segment(*id), Ok(Segment::Point(_))) =>
                            {
                                Some(Some(*id))
                            }
                            _ => None,
                        })
                        .collect::<Option<Vec<_>>>();
                    if let Some(points) = points {
                        before.join(points.iter().copied());
                        retained.join(
                            points
                                .into_iter()
                                .filter(|id| id.is_none_or(|id| !self.segment_will_be_deleted(id, deleted))),
                        );
                    }
                }
                Constraint::Mirror(mirror) => {
                    let mapping = self.mirror_point_mapping(mirror)?;
                    for id in mapping.keys() {
                        before.representative(Some(*id));
                    }
                    if mirror_ids.contains(id) {
                        affected.extend(mapping.keys().copied());
                        mirrors.push(mirror.clone());
                    }
                    mappings.push(mapping);
                }
                Constraint::Symmetric(symmetric) if !deleted_constraints.contains(id) => {
                    if let [a, b] = symmetric.input.as_slice() {
                        symmetric_pairs.insert((symmetric.axis, [(*a).min(*b), (*a).max(*b)]));
                    }
                }
                _ => {}
            }
        }

        // Propagate endpoint equality through each reflection separately, including nested mirrors.
        loop {
            let groups = before.groups();
            let mut changed = false;
            for mapping in &mappings {
                for group in &groups {
                    changed |= before.join(
                        group
                            .iter()
                            .flat_map(|id| mapping.get(id).into_iter().flatten().copied())
                            .map(Some),
                    );
                }
            }
            if !changed {
                break;
            }
        }
        for group in before.groups() {
            if !group.iter().any(|id| affected.contains(id)) {
                continue;
            }
            let mut roots = HashSet::new();
            let survivors = group
                .into_iter()
                .filter(|id| !self.segment_will_be_deleted(*id, deleted))
                .collect::<Vec<_>>();
            for point in &survivors {
                roots.insert(retained.representative(Some(*point)));
            }
            if roots.len() >= 2 {
                let inputs = survivors
                    .iter()
                    .map(|id| self.point_id_to_ast_reference(*id, new_ast))
                    .collect::<Result<Vec<_>, _>>()?;
                self.mutate_ast(
                    new_ast,
                    sketch,
                    AstMutateCommand::AddSketchBlockExprStmt {
                        expr: create_coincident_ast(inputs),
                    },
                )?;
                retained.join(survivors.into_iter().map(Some));
            }
        }
        for mirror in mirrors {
            if self.segment_will_be_deleted(mirror.axis, deleted) {
                continue;
            }
            let axis = self.symmetric_axis_id_to_ast_reference(mirror.axis, new_ast)?;
            for [source, mate] in mirror.input {
                if self.segment_will_be_deleted(source, deleted) || self.segment_will_be_deleted(mate, deleted) {
                    continue;
                }
                let source_points = mirror_point_ids(source, self.mirror_segment(source)?);
                let mate_points = mirror_point_ids(mate, self.mirror_segment(mate)?);
                for (source, mate) in source_points.into_iter().zip(mate_points) {
                    if !symmetric_pairs.insert((mirror.axis, [source.min(mate), source.max(mate)])) {
                        continue;
                    }
                    let inputs = vec![
                        self.point_id_to_ast_reference(source, new_ast)?,
                        self.point_id_to_ast_reference(mate, new_ast)?,
                    ];
                    self.mutate_ast(
                        new_ast,
                        sketch,
                        AstMutateCommand::AddSketchBlockExprStmt {
                            expr: create_symmetric_ast(inputs, axis.clone()),
                        },
                    )?;
                }
            }
        }
        Ok(())
    }

    fn mirror_point_mapping(&self, mirror: &kcl_api::Mirror) -> Result<BTreeMap<ObjectId, Vec<ObjectId>>, KclError> {
        let mut mapping: BTreeMap<ObjectId, Vec<ObjectId>> = BTreeMap::new();
        for [source, mate] in &mirror.input {
            let source_points = mirror_point_ids(*source, self.mirror_segment(*source)?);
            let mate_points = mirror_point_ids(*mate, self.mirror_segment(*mate)?);
            if source_points.len() != mate_points.len() {
                return Err(KclError::refactor("Mirror pair has mismatched geometry".to_owned()));
            }
            for (source, mate) in source_points.into_iter().zip(mate_points) {
                mapping.entry(source).or_default().push(mate);
                mapping.entry(mate).or_default().push(source);
            }
        }
        if let Segment::Line(axis) = self.mirror_segment(mirror.axis)? {
            for point in [axis.start, axis.end] {
                mapping.entry(point).or_default().push(point);
            }
        }
        Ok(mapping)
    }
}

#[derive(Default)]
struct MirrorPointGroups {
    // None represents the shared ORIGIN in point coincidence constraints.
    parents: HashMap<Option<ObjectId>, Option<ObjectId>>,
}

impl MirrorPointGroups {
    fn representative(&mut self, point: Option<ObjectId>) -> Option<ObjectId> {
        self.parents.entry(point).or_insert(point);
        let mut root = point;
        while self.parents[&root] != root {
            root = self.parents[&root];
        }
        self.parents.insert(point, root);
        root
    }

    fn join(&mut self, points: impl IntoIterator<Item = Option<ObjectId>>) -> bool {
        let mut points = points.into_iter();
        let Some(first) = points.next() else { return false };
        let mut root = self.representative(first);
        let mut changed = false;
        for point in points {
            let other = self.representative(point);
            if root != other {
                self.parents.insert(root.max(other), root.min(other));
                root = root.min(other);
                changed = true;
            }
        }
        changed
    }

    fn groups(&mut self) -> Vec<Vec<ObjectId>> {
        let mut points = self.parents.keys().flatten().copied().collect::<Vec<_>>();
        points.sort_unstable();
        let mut groups = BTreeMap::<_, Vec<_>>::new();
        for point in points {
            groups.entry(self.representative(Some(point))).or_default().push(point);
        }
        groups.into_values().collect()
    }
}

#[cfg(test)]
mod coincidence_tests;

fn mirror_point_ids(id: ObjectId, segment: &Segment) -> Vec<ObjectId> {
    match segment {
        Segment::Point(_) => vec![id],
        Segment::Line(line) => vec![line.start, line.end],
        Segment::Arc(arc) => vec![arc.start, arc.end, arc.center],
        Segment::Circle(circle) => vec![circle.start, circle.center],
        Segment::ControlPointSpline(spline) => spline.controls.clone(),
    }
}

fn mirror_array(elements: Vec<ast::Expr>) -> ast::Expr {
    ast::Expr::ArrayExpression(BoxNode::new(ast::Node::no_src(ast::ArrayExpression {
        elements,
        digest: None,
        non_code_meta: Default::default(),
    })))
}

fn mirror_call(function: &str, unlabeled: Option<ast::Expr>, arguments: Vec<(&str, ast::Expr)>) -> ast::Expr {
    ast::Expr::CallExpressionKw(BoxNode::new(ast::Node::no_src(ast::CallExpressionKw {
        callee: ast::Node::no_src(ast_sketch2_name(function)),
        unlabeled,
        arguments: arguments
            .into_iter()
            .map(|(label, arg)| ast::LabeledArg {
                label: Some(ast::Identifier::new(label)),
                arg,
            })
            .collect(),
        digest: None,
        non_code_meta: Default::default(),
        block: None,
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    const SOURCE: &str = r#"@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  axis = line(start = [1mm, 2mm], end = [5mm, 6mm], construction = true)
  original = line(start = [5mm, 1mm], end = [6mm, 1mm])
  curved = arc(start = [6mm, 1mm], end = [5mm, 2mm], center = [5mm, 1mm])
  round = circle(start = [9mm, 1mm], center = [8mm, 1mm])
  marker = point(at = [10mm, 1mm])
}
"#;

    async fn seeded() -> (FrontendState, ExecutorContext, ObjectId, ObjectId, Vec<ObjectId>) {
        seeded_from(SOURCE).await
    }

    async fn seeded_from(source: &str) -> (FrontendState, ExecutorContext, ObjectId, ObjectId, Vec<ObjectId>) {
        let ctx = ExecutorContext::new_mock(None).await;
        let program = Program::parse(source).unwrap().0.unwrap();
        let outcome = ctx.run_mock(&program, &MockConfig::default()).await.unwrap();
        let mut frontend = FrontendState::new();
        frontend.program = program;
        frontend.update_state_after_exec(outcome, true);
        let sketch_id = frontend
            .scene_graph
            .objects
            .iter()
            .find(|object| matches!(object.kind, ObjectKind::Sketch(_)))
            .unwrap()
            .id;
        let mut elements = frontend
            .scene_graph
            .objects
            .iter()
            .filter_map(|object| match &object.kind {
                ObjectKind::Segment {
                    segment: Segment::Line(line),
                } if line.owner.is_none() => Some(object.id),
                ObjectKind::Segment {
                    segment: Segment::Arc(_) | Segment::Circle(_),
                } => Some(object.id),
                ObjectKind::Segment {
                    segment: Segment::Point(point),
                } if point.owner.is_none() => Some(object.id),
                _ => None,
            })
            .collect::<Vec<_>>();
        let axis = elements.remove(0);
        (frontend, ctx, sketch_id, axis, elements)
    }

    fn mirror(frontend: &FrontendState) -> (ObjectId, kcl_api::Mirror) {
        frontend
            .scene_graph
            .objects
            .iter()
            .find_map(|object| match &object.kind {
                ObjectKind::Constraint {
                    constraint: Constraint::Mirror(mirror),
                } => Some((object.id, mirror.clone())),
                _ => None,
            })
            .unwrap()
    }

    #[tokio::test]
    async fn mirror_mixed_geometry_across_offset_diagonal_and_break() {
        let (mut frontend, ctx, sketch, axis, elements) = seeded().await;
        let (saved_source, scene) = frontend
            .mirror_segments(&ctx, Version(0), sketch, elements, axis)
            .await
            .unwrap();
        let checkpoint = frontend
            .create_sketch_checkpoint(&ctx.cache, scene.exec_outcome)
            .await
            .unwrap();
        let saved_program = Program::parse(&saved_source.text).unwrap().0.unwrap();
        let reloaded = ctx.run_mock(&saved_program, &MockConfig::default()).await.unwrap();
        assert_eq!(
            reloaded
                .scene_objects
                .iter()
                .filter(|object| matches!(
                    object.kind,
                    ObjectKind::Constraint {
                        constraint: Constraint::Mirror(_)
                    }
                ))
                .count(),
            1
        );
        let (mirror_id, group) = mirror(&frontend);
        assert_eq!(group.input.len(), 4);
        for [source, mate] in &group.input {
            let source_segment = frontend.mirror_segment(*source).unwrap();
            let mate_segment = frontend.mirror_segment(*mate).unwrap();
            if let (Segment::Arc(source), Segment::Arc(mate)) = (source_segment, mate_segment) {
                assert_ne!(source.direction, mate.direction);
            }
            for (source, mate) in mirror_point_ids(*source, source_segment)
                .into_iter()
                .zip(mirror_point_ids(*mate, mate_segment))
            {
                let original = frontend.mirror_point_position(source).unwrap();
                let reflected = frontend.mirror_point_position(mate).unwrap();
                assert!((reflected[0] - (original[1] - 1.0)).abs() < 1e-6);
                assert!((reflected[1] - (original[0] + 1.0)).abs() < 1e-6);
            }
        }
        let (source, _) = frontend
            .delete_objects(&ctx, Version(0), sketch, vec![mirror_id], vec![])
            .await
            .unwrap();
        assert!(!source.text.contains("  mirror("));
        assert_eq!(source.text.matches("symmetric(").count(), 8);
        assert!(!frontend.scene_graph.objects.iter().any(|object| matches!(
            object.kind,
            ObjectKind::Constraint {
                constraint: Constraint::Mirror(_)
            }
        )));
        frontend
            .restore_sketch_checkpoint(&ctx.cache, checkpoint)
            .await
            .unwrap();
        assert_eq!(mirror(&frontend).1.input.len(), 4);
        let (source, _) = frontend
            .delete_objects(&ctx, Version(0), sketch, vec![], vec![axis])
            .await
            .unwrap();
        assert!(!source.text.contains("  mirror("));
        assert!(!source.text.contains("symmetric("));
        ctx.close().await;
    }

    #[tokio::test]
    async fn deleting_mirror_source_or_mate_preserves_other_symmetric_pairs() {
        for side in 0..2 {
            let (mut frontend, ctx, sketch, axis, elements) = seeded().await;
            frontend
                .mirror_segments(&ctx, Version(0), sketch, elements, axis)
                .await
                .unwrap();
            let (_, group) = mirror(&frontend);
            let deleted_arc = group.input[1][side];
            let (source, _) = frontend
                .delete_objects(&ctx, Version(0), sketch, vec![], vec![deleted_arc])
                .await
                .unwrap();
            assert!(!source.text.contains("  mirror("));
            assert_eq!(source.text.matches("symmetric(").count(), 5);
            ctx.close().await;
        }
    }

    #[tokio::test]
    async fn mirror_rejects_invalid_selection_without_mutating_source() {
        let (mut frontend, ctx, sketch, axis, _) = seeded().await;
        let source = frontend.program.original_file_contents.clone();
        frontend
            .mirror_segments(&ctx, Version(0), sketch, vec![axis], axis)
            .await
            .expect_err("the mirror axis cannot also be selected for mirroring");
        assert_eq!(frontend.program.original_file_contents, source);
        frontend
            .mirror_segments(&ctx, Version(0), sketch, vec![], axis)
            .await
            .expect_err("mirroring an empty selection must fail");
        assert_eq!(frontend.program.original_file_contents, source);
        ctx.close().await;
    }

    #[tokio::test]
    async fn mirror_partial_tangent_chain_keeps_source_constraints_when_mate_is_deleted() {
        let (mut frontend, ctx, sketch, axis, elements) = seeded_from(
            r#"
@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  axis = line(start = [-8mm, -10mm], end = [8mm, 14mm], construction = true)
  first = line(start = [var 10mm, var -2mm], end = [var 18mm, var -2mm])
  curved = arc(start = [var 18mm, var -2mm], end = [var 22mm, var 2mm], center = [var 18mm, var 2mm])
  last = line(start = [var 22mm, var 2mm], end = [var 22mm, var 9mm])
  coincident([first.end, curved.start])
  coincident([curved.end, last.start])
  tangent([first, curved])
  tangent([curved, last])
}
"#,
        )
        .await;
        frontend
            .mirror_segments(&ctx, Version(0), sketch, elements, axis)
            .await
            .unwrap();
        let (_, group) = mirror(&frontend);
        assert_eq!(group.input.len(), 3);
        let arc_mate = group.input[1][1];
        let (source, _) = frontend
            .delete_objects(&ctx, Version(0), sketch, vec![], vec![arc_mate])
            .await
            .unwrap();
        assert_eq!(source.text.matches("symmetric(").count(), 4);
        assert_eq!(source.text.matches("tangent(").count(), 2);
        assert_eq!(source.text.matches("coincident(").count(), 2);
        ctx.close().await;
    }
}
