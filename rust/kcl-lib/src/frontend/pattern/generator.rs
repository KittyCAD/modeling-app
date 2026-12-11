use super::*;

impl FrontendState {
    pub(super) fn prepare_pattern(
        &mut self,
        sketch_id: ObjectId,
        segments: Vec<ObjectId>,
        guide: ObjectId,
        count: u32,
    ) -> Result<(ast::Node<ast::Program>, AstNodeRef), KclError> {
        validate_count(count)?;
        let Some(Object {
            kind: ObjectKind::Sketch(sketch),
            ..
        }) = self.scene_graph.objects.get(sketch_id.0)
        else {
            return Err(KclError::refactor("Pattern requires a sketch".to_owned()));
        };
        let mut selected = segments.into_iter().collect::<AhashIndexSet<_>>();
        if selected.is_empty()
            || selected.contains(&guide)
            || !sketch.segments.contains(&guide)
            || selected.iter().any(|id| !sketch.segments.contains(id))
        {
            return Err(KclError::refactor(
                "Select elements and a separate guide in the current sketch".to_owned(),
            ));
        }
        let owners = selected.clone();
        selected.retain(|id| {
            let owner = match self.mirror_segment(*id) {
                Ok(Segment::Point(point)) => point.owner,
                Ok(Segment::Line(line)) => line.owner,
                _ => None,
            };
            !owner.is_some_and(|owner| owners.contains(&owner))
        });
        if matches!(self.mirror_segment(guide)?, Segment::Line(line) if line.owner.is_some())
            || selected
                .iter()
                .any(|id| matches!(self.mirror_segment(*id), Ok(Segment::Point(point)) if point.owner == Some(guide)))
        {
            return Err(KclError::refactor(
                "Select source elements separate from the pattern guide".to_owned(),
            ));
        }
        let mut program = self.program.ast.clone();
        let guide = self.mirror_segment_reference(guide, &mut program)?;
        let input = selected
            .into_iter()
            .map(|id| self.mirror_segment_reference(id, &mut program))
            .collect::<Result<Vec<_>, _>>()?;
        self.mutate_ast(
            &mut program,
            sketch_id,
            AstMutateCommand::AddSketchBlockVarDecl {
                prefix: "instances".to_owned(),
                expr: mirror_call(
                    "pattern",
                    Some(mirror_array(input)),
                    vec![("guide", guide), ("count", count_expr(count))],
                ),
            },
        )
        .map(|(reference, _)| (program, reference))
    }

    pub async fn set_pattern_count(
        &mut self,
        ctx: &ExecutorContext,
        _version: Version,
        sketch: ObjectId,
        pattern_id: ObjectId,
        count: u32,
    ) -> ExecResult<(SourceDelta, SceneGraphDelta)> {
        validate_count(count).map_err(KclErrorWithOutputs::no_outputs)?;
        let Some(Object {
            kind: ObjectKind::Sketch(sketch_object),
            ..
        }) = self.scene_graph.objects.get(sketch.0)
        else {
            return Err(KclErrorWithOutputs::no_outputs(KclError::refactor(
                "Pattern requires a sketch".to_owned(),
            )));
        };
        if !sketch_object.constraints.contains(&pattern_id) {
            return Err(KclErrorWithOutputs::no_outputs(KclError::refactor(
                "Pattern is not in the current sketch".to_owned(),
            )));
        }
        let ObjectKind::Constraint {
            constraint: Constraint::Pattern(pattern),
        } = &self
            .scene_graph
            .objects
            .get(pattern_id.0)
            .ok_or_else(|| KclErrorWithOutputs::no_outputs(KclError::refactor("Pattern not found".to_owned())))?
            .kind
        else {
            return Err(KclErrorWithOutputs::no_outputs(KclError::refactor(
                "Select a pattern to change its count".to_owned(),
            )));
        };
        let previous = pattern.input.first().map_or(0, Vec::len);
        let removed = pattern
            .input
            .iter()
            .flat_map(|row| row.iter().skip(count as usize).copied())
            .collect::<AhashIndexSet<_>>();
        if (count as usize) < previous {
            references::check_count_references(
                &self.program.ast,
                &self.scene_graph.objects[pattern_id.0].source,
                &self.scene_graph.objects[sketch.0].source,
                count as usize,
            )
            .map_err(KclErrorWithOutputs::no_outputs)?;
            let dependents = self
                .find_referenced_constraints(sketch, &removed)
                .map_err(KclErrorWithOutputs::no_outputs)?;
            if dependents.iter().any(|id| *id != pattern_id) {
                return Err(KclErrorWithOutputs::no_outputs(KclError::refactor(
                    "Cannot remove pattern instances referenced by other constraints. Remove those references or break the pattern first.".to_owned(),
                )));
            }
        }
        let pattern_source = self.scene_graph.objects[pattern_id.0].source.clone();
        let sketch_ref =
            sketch_block_ref_from_id(&self.scene_graph, sketch).map_err(KclErrorWithOutputs::no_outputs)?;
        let mut program = self.program.ast.clone();
        let mut expression =
            source::pattern_initializer(&program, &pattern_source).map_err(KclErrorWithOutputs::no_outputs)?;
        let ast::Expr::CallExpressionKw(call) = &mut expression else {
            return Err(KclErrorWithOutputs::no_outputs(KclError::refactor(
                "Pattern source is not a generator".to_owned(),
            )));
        };
        let argument = call
            .arguments
            .iter_mut()
            .find(|argument| argument.label.as_ref().is_some_and(|label| label.name == "count"))
            .ok_or_else(|| {
                KclErrorWithOutputs::no_outputs(KclError::refactor("Pattern count argument is missing".to_owned()))
            })?;
        argument.arg = count_expr(count);
        source::replace_pattern_initializer(&mut program, &pattern_source, expression)
            .map_err(KclErrorWithOutputs::no_outputs)?;
        if (count as usize) < previous {
            let candidate = parse_frontend_mutation_source(
                &source_from_ast(&program),
                "Error parsing pattern count edit",
                "No AST produced after pattern count edit",
            )?;
            let mut validation = ctx.clone().with_cache(crate::execution::Cache::default());
            validation.execution_callbacks = None;
            let outcome = validation
                .run_mock(
                    &candidate,
                    &MockConfig {
                        use_prev_memory: false,
                        ..Default::default()
                    },
                )
                .await?;
            ensure_pattern_solution(&outcome)?;
        }
        self.execute_pattern_program(ctx, sketch, sketch_ref, program, Some(pattern_source))
            .await
    }

    pub(super) async fn execute_pattern_program(
        &mut self,
        ctx: &ExecutorContext,
        sketch: ObjectId,
        sketch_ref: AstNodeRef,
        program: ast::Node<ast::Program>,
        selected: Option<SourceRef>,
    ) -> ExecResult<(SourceDelta, SceneGraphDelta)> {
        let text = source_from_ast(&program);
        let program = parse_frontend_mutation_source(
            &text,
            "Error parsing pattern edit",
            "No AST produced after pattern edit",
        )?;
        let mut truncated = program.clone();
        only_sketch_block(&mut truncated.ast, &sketch_ref, ChangeKind::Edit)
            .map_err(KclErrorWithOutputs::no_outputs)?;
        let outcome = ctx.run_mock(&truncated, &MockConfig::new_sketch_mode(sketch)).await?;
        ensure_pattern_solution(&outcome)?;
        let mut next = self.clone();
        next.program = program;
        let outcome = next.update_state_after_exec(outcome, true);
        let source_delta = next.commit_var_solutions_to_program(&outcome, "editing pattern")?;
        let new_objects = selected
            .and_then(|selected| {
                next.scene_graph
                    .objects
                    .iter()
                    .find(|object| {
                        matches!(
                            object.kind,
                            ObjectKind::Constraint {
                                constraint: Constraint::Pattern(_)
                            }
                        ) && same_source(&object.source, &selected)
                    })
                    .map(|object| object.id)
            })
            .into_iter()
            .collect();
        let scene = SceneGraphDelta {
            new_graph: next.scene_graph_for_ui(),
            new_objects,
            invalidates_ids: true,
            exec_outcome: outcome,
        };
        *self = next;
        Ok((source_delta, scene))
    }
}

pub(super) fn ensure_pattern_solution(outcome: &ExecOutcome) -> ExecResult<()> {
    ensure_pattern_objects(outcome, &outcome.scene_objects)
}

pub(super) fn ensure_pattern_scene(scene: &SceneGraphDelta) -> ExecResult<()> {
    ensure_pattern_objects(&scene.exec_outcome, &scene.new_graph.objects)
}

fn ensure_pattern_objects(outcome: &ExecOutcome, objects: &[Object]) -> ExecResult<()> {
    let error = outcome.issues.iter().find(|issue| issue.severity.is_err());
    let conflict = objects.iter().any(|object| {
        matches!(&object.kind,
        ObjectKind::Segment { segment: Segment::Point(point) } if point.freedom == Freedom::Conflict)
    });
    if error.is_some() || conflict {
        return Err(KclErrorWithOutputs::from_error_outcome(
            KclError::refactor(error.map_or_else(
                || "Pattern conflicts with existing sketch constraints".to_owned(),
                |issue| issue.message.clone(),
            )),
            outcome.clone(),
        ));
    }
    Ok(())
}

pub(super) fn same_source(a: &SourceRef, b: &SourceRef) -> bool {
    match (a, b) {
        (SourceRef::Simple { node_path: Some(a), .. }, SourceRef::Simple { node_path: Some(b), .. }) => a == b,
        _ => a == b,
    }
}

fn validate_count(count: u32) -> Result<(), KclError> {
    if !(2..=100).contains(&count) {
        return Err(KclError::refactor(
            "Patterns require 2 to 100 total instances".to_owned(),
        ));
    }
    Ok(())
}

fn count_expr(count: u32) -> ast::Expr {
    ast::Expr::Literal(BoxNode::new(ast::Node::no_src(ast::Literal::from(
        ast::NumericLiteral {
            value: f64::from(count),
            suffix: NumericSuffix::None,
            raw: count.to_string(),
            digest: None,
        },
    ))))
}
