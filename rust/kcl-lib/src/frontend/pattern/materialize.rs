use super::*;

impl FrontendState {
    pub(super) fn pattern_member_reference(
        &self,
        id: ObjectId,
        program: &mut ast::Node<ast::Program>,
    ) -> Result<Option<ast::Expr>, KclError> {
        for object in &self.scene_graph.objects {
            let ObjectKind::Constraint {
                constraint: Constraint::Pattern(pattern),
            } = &object.kind
            else {
                continue;
            };
            for (element, row) in pattern.input.iter().enumerate() {
                if let Some(instance) = row.iter().skip(1).position(|member| *member == id) {
                    let reference = get_or_insert_ast_reference(program, &object.source, "instances", None)?;
                    return Ok(Some(create_index_expression(
                        create_index_expression(reference, instance + 1),
                        element,
                    )));
                }
            }
        }
        Ok(None)
    }

    pub(in crate::frontend) fn segment_ast_reference(
        &self,
        id: ObjectId,
        program: &mut ast::Node<ast::Program>,
        prefix: &str,
        property: Option<&str>,
    ) -> Result<ast::Expr, KclError> {
        if let Some(reference) = self.pattern_member_reference(id, program)? {
            return Ok(property.map_or_else(
                || reference.clone(),
                |property| create_member_expression(reference.clone(), property),
            ));
        }
        get_or_insert_ast_reference(program, &self.scene_graph.objects[id.0].source, prefix, property)
    }

    pub(super) fn pattern_groups_for_members(&self, members: &AhashIndexSet<ObjectId>) -> AhashIndexSet<ObjectId> {
        self.scene_graph
            .objects
            .iter()
            .filter_map(|object| {
                let ObjectKind::Constraint {
                    constraint: Constraint::Pattern(pattern),
                } = &object.kind
                else {
                    return None;
                };
                (members.contains(&object.id)
                    || pattern
                        .input
                        .iter()
                        .flatten()
                        .any(|id| self.segment_will_be_deleted(*id, members)))
                .then_some(object.id)
            })
            .collect()
    }

    pub(super) async fn materialize_pattern_groups(
        &mut self,
        ctx: &ExecutorContext,
        sketch: ObjectId,
        groups: &AhashIndexSet<ObjectId>,
        released: &AhashIndexSet<ObjectId>,
    ) -> ExecResult<(SourceDelta, SceneGraphDelta, BTreeMap<ObjectId, ObjectId>)> {
        let before = self.scene_graph.clone();
        let mut program = self.program.ast.clone();
        let sketch_ref = sketch_block_ref_from_id(&before, sketch).map_err(KclErrorWithOutputs::no_outputs)?;
        let plans = groups
            .iter()
            .map(|id| {
                let object = &before.objects[id.0];
                let ObjectKind::Constraint {
                    constraint: Constraint::Pattern(pattern),
                } = &object.kind
                else {
                    return Err(KclError::refactor("Expected a pattern generator".to_owned()));
                };
                Ok((object.source.clone(), pattern.clone()))
            })
            .collect::<Result<Vec<_>, _>>()
            .map_err(KclErrorWithOutputs::no_outputs)?;
        self.preserve_transform_joints(
            &mut program,
            sketch,
            groups,
            &AhashIndexSet::default(),
            &AhashIndexSet::default(),
        )
        .map_err(KclErrorWithOutputs::no_outputs)?;
        for (origin, pattern) in &plans {
            let count = pattern.input.first().map_or(0, Vec::len);
            let divisions = if matches!(self.mirror_segment(pattern.guide), Ok(Segment::Circle(_))) {
                count
            } else {
                count.saturating_sub(1)
            };
            let mut instances = Vec::with_capacity(count);
            for instance in 0..count {
                let mut elements = Vec::with_capacity(pattern.input.len());
                for row in &pattern.input {
                    let id = row[instance];
                    let expression = if instance == 0 {
                        self.mirror_segment_reference(id, &mut program)
                    } else {
                        self.materialized_segment_constructor(id)
                    }
                    .map_err(KclErrorWithOutputs::no_outputs)?;
                    elements.push(expression);
                    if instance > 0 && !released.contains(&id) {
                        self.add_pattern_mate(
                            sketch,
                            kcl_api::PatternMate {
                                input: [row[0], id],
                                guide: pattern.guide,
                                fraction: [instance as u32, divisions as u32],
                            },
                            &mut program,
                        )
                        .map_err(KclErrorWithOutputs::no_outputs)?;
                    }
                }
                instances.push(mirror_array(elements));
            }
            source::replace_pattern_initializer(&mut program, origin, mirror_array(instances))
                .map_err(KclErrorWithOutputs::no_outputs)?;
        }
        let (source_delta, scene) = self
            .execute_pattern_program(ctx, sketch, sketch_ref, program, None)
            .await?;
        let mut mapping = BTreeMap::new();
        for object in &before.objects {
            if let Some(next) = self.scene_graph.objects.iter().find(|next| {
                same_kind(&next.kind, &object.kind)
                    && generator::same_source(&object.source, &next.source)
                    && matches!(
                        (&object.source, &next.source),
                        (
                            SourceRef::Simple { node_path: Some(_), .. },
                            SourceRef::Simple { node_path: Some(_), .. }
                        )
                    )
            }) {
                mapping.insert(object.id, next.id);
                self.map_segment_points(&before, object.id, next.id, &mut mapping);
                if let (
                    ObjectKind::Constraint {
                        constraint: Constraint::Pattern(old),
                    },
                    ObjectKind::Constraint {
                        constraint: Constraint::Pattern(new),
                    },
                ) = (&object.kind, &next.kind)
                {
                    for (old, new) in old.input.iter().flatten().zip(new.input.iter().flatten()) {
                        mapping.insert(*old, *new);
                        self.map_segment_points(&before, *old, *new, &mut mapping);
                    }
                }
            }
        }
        for (origin, pattern) in plans {
            for (element, row) in pattern.input.iter().enumerate() {
                for (instance, old) in row.iter().enumerate().skip(1) {
                    let reference = source::array_member_source(&self.program.ast, &origin, instance, element)
                        .map_err(KclErrorWithOutputs::no_outputs)?;
                    let new = self
                        .scene_graph
                        .objects
                        .iter()
                        .find(|object| {
                            is_top_level_segment(&object.kind) && generator::same_source(&object.source, &reference)
                        })
                        .ok_or_else(|| {
                            KclErrorWithOutputs::no_outputs(KclError::refactor(
                                "Materialized pattern element not found".to_owned(),
                            ))
                        })?
                        .id;
                    mapping.insert(*old, new);
                    self.map_segment_points(&before, *old, new, &mut mapping);
                }
            }
        }
        Ok((source_delta, scene, mapping))
    }

    fn map_segment_points(
        &self,
        before: &SceneGraph,
        old: ObjectId,
        new: ObjectId,
        mapping: &mut BTreeMap<ObjectId, ObjectId>,
    ) {
        if let (
            Some(Object {
                kind: ObjectKind::Segment { segment: old_segment },
                ..
            }),
            Some(Object {
                kind: ObjectKind::Segment { segment: new_segment },
                ..
            }),
        ) = (before.objects.get(old.0), self.scene_graph.objects.get(new.0))
        {
            for (old, new) in mirror_point_ids(old, old_segment)
                .into_iter()
                .zip(mirror_point_ids(new, new_segment))
            {
                mapping.insert(old, new);
            }
            if matches!(old_segment, Segment::ControlPointSpline(_)) {
                for object in &before.objects {
                    let ObjectKind::Segment {
                        segment: Segment::Line(edge),
                    } = &object.kind
                    else {
                        continue;
                    };
                    if edge.owner != Some(old) {
                        continue;
                    }
                    if let Some(next) = self.scene_graph.objects.iter().find(|object| {
                        matches!(&object.kind,
                        ObjectKind::Segment { segment: Segment::Line(candidate) }
                        if candidate.owner == Some(new) && mapping.get(&edge.start) == Some(&candidate.start)
                            && mapping.get(&edge.end) == Some(&candidate.end))
                    }) {
                        mapping.insert(object.id, next.id);
                    }
                }
            }
        }
    }

    pub(in crate::frontend) async fn edit_generated_pattern_members(
        &mut self,
        ctx: &ExecutorContext,
        version: Version,
        sketch: ObjectId,
        segments: &[ExistingSegmentCtor],
    ) -> ExecResult<Option<(SourceDelta, SceneGraphDelta)>> {
        if let Some(result) = self.edit_linked_pattern_members(ctx, version, sketch, segments).await? {
            return Ok(Some(result));
        }
        let mut targets = AhashIndexSet::default();
        let mut released = AhashIndexSet::default();
        for edit in segments {
            let owner = match self.mirror_segment(edit.id).map_err(KclErrorWithOutputs::no_outputs)? {
                Segment::Point(point) => point.owner.unwrap_or(edit.id),
                Segment::Line(line) => line.owner.unwrap_or(edit.id),
                _ => edit.id,
            };
            let generated = self.scene_graph.objects.iter().any(|object| {
                matches!(&object.kind,
                ObjectKind::Constraint { constraint: Constraint::Pattern(pattern) }
                if pattern.input.iter().any(|row| row.iter().skip(1).any(|id| *id == owner)))
            });
            let construction_changed = ctor_construction(&edit.ctor).is_some_and(|construction| {
                self.mirror_segment(owner)
                    .ok()
                    .is_some_and(|old| segment_construction(old) != construction)
            });
            if generated || construction_changed {
                targets.insert(owner);
                if generated && !construction_changed {
                    released.insert(owner);
                }
            }
        }
        let groups = self.pattern_groups_for_members(&targets);
        if groups.is_empty() {
            return Ok(None);
        }
        let commit = self.next_edit_commits_solver_solutions.unwrap_or(true);
        let mut next = self.clone();
        let (_, _, mapping) = next.materialize_pattern_groups(ctx, sketch, &groups, &released).await?;
        let segments = segments
            .iter()
            .cloned()
            .map(|mut edit| {
                edit.id = *mapping.get(&edit.id).unwrap_or(&edit.id);
                edit
            })
            .collect();
        if let Some(ids) = &mut next.next_drag_anchor_segment_ids {
            *ids = ids.iter().map(|id| *mapping.get(id).unwrap_or(id)).collect();
        }
        if let Some(anchors) = &mut next.next_segment_drag_anchors {
            for anchor in anchors {
                anchor.segment_id = *mapping.get(&anchor.segment_id).unwrap_or(&anchor.segment_id);
            }
        }
        if let Some(edits) = &mut next.next_constraint_label_edits {
            for edit in edits {
                edit.constraint_id = *mapping.get(&edit.constraint_id).unwrap_or(&edit.constraint_id);
            }
        }
        let (mut source, mut scene) = Box::pin(SketchApi::edit_segments(
            &mut next,
            ctx,
            version,
            *mapping.get(&sketch).unwrap_or(&sketch),
            segments,
        ))
        .await?;
        generator::ensure_pattern_scene(&scene)?;
        scene.invalidates_ids = commit;
        if commit {
            *self = next;
        } else {
            super::preview::restore_preview_ids(&mut scene, &self.scene_graph, &mapping)
                .map_err(KclErrorWithOutputs::no_outputs)?;
            source.text = self.program.original_file_contents.clone();
        }
        Ok(Some((source, scene)))
    }

    pub(in crate::frontend) async fn delete_pattern_members(
        &mut self,
        ctx: &ExecutorContext,
        version: Version,
        sketch: ObjectId,
        constraints: &[ObjectId],
        segments: &[ObjectId],
    ) -> ExecResult<Option<(SourceDelta, SceneGraphDelta)>> {
        let mut targets = constraints
            .iter()
            .chain(segments)
            .copied()
            .collect::<AhashIndexSet<_>>();
        for id in segments {
            match self.mirror_segment(*id).map_err(KclErrorWithOutputs::no_outputs)? {
                Segment::Point(point) => {
                    if let Some(owner) = point.owner {
                        targets.insert(owner);
                    }
                }
                Segment::Line(line) => {
                    if let Some(owner) = line.owner {
                        targets.insert(owner);
                    }
                }
                _ => {}
            }
        }
        let mut groups = self.pattern_groups_for_members(&targets);
        groups.extend(self.scene_graph.objects.iter().filter_map(|object| {
            let ObjectKind::Constraint {
                constraint: Constraint::Pattern(pattern),
            } = &object.kind
            else {
                return None;
            };
            self.segment_will_be_deleted(pattern.guide, &targets)
                .then_some(object.id)
        }));
        if groups.is_empty() {
            return Ok(None);
        }
        let mut next = self.clone();
        let (source, mut scene, mapping) = next
            .materialize_pattern_groups(ctx, sketch, &groups, &AhashIndexSet::default())
            .await?;
        let constraints = constraints
            .iter()
            .filter(|id| !groups.contains(*id))
            .map(|id| *mapping.get(id).unwrap_or(id))
            .collect::<Vec<_>>();
        let segments = segments
            .iter()
            .map(|id| *mapping.get(id).unwrap_or(id))
            .collect::<Vec<_>>();
        let result = if constraints.is_empty() && segments.is_empty() {
            scene.invalidates_ids = true;
            (source, scene)
        } else {
            let (source, mut scene) = Box::pin(SketchApi::delete_objects(
                &mut next,
                ctx,
                version,
                *mapping.get(&sketch).unwrap_or(&sketch),
                constraints,
                segments,
            ))
            .await?;
            scene.invalidates_ids = true;
            (source, scene)
        };
        *self = next;
        Ok(Some(result))
    }

    fn materialized_segment_constructor(&self, id: ObjectId) -> Result<ast::Expr, KclError> {
        let point = |id| -> Result<ast::Expr, KclError> {
            let [x, y] = self.mirror_point_position(id)?;
            let units = self.default_length_unit().into();
            to_ast_point2d(&Point2d {
                x: Expr::Var(Number { value: x, units }),
                y: Expr::Var(Number { value: y, units }),
            })
            .map_err(|error| KclError::refactor(error.to_string()))
        };
        let (function, mut arguments, construction) = match self.mirror_segment(id)? {
            Segment::Point(_) => (POINT_FN, vec![(POINT_AT_PARAM, point(id)?)], false),
            Segment::Line(line) => (
                LINE_FN,
                vec![
                    (LINE_START_PARAM, point(line.start)?),
                    (LINE_END_PARAM, point(line.end)?),
                ],
                line.construction,
            ),
            Segment::Arc(arc) => {
                let mut arguments = vec![
                    (ARC_START_PARAM, point(arc.start)?),
                    (ARC_END_PARAM, point(arc.end)?),
                    (ARC_CENTER_PARAM, point(arc.center)?),
                ];
                if arc.direction == ArcDirection::Cw {
                    arguments.push((ARC_DIRECTION_PARAM, ast_name_expr(ARC_DIRECTION_CW_NAME.to_owned())));
                }
                (ARC_FN, arguments, arc.construction)
            }
            Segment::Circle(circle) => (
                CIRCLE_FN,
                vec![
                    (CIRCLE_START_PARAM, point(circle.start)?),
                    (CIRCLE_CENTER_PARAM, point(circle.center)?),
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
                            .map(point)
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
        Ok(mirror_call(function, None, arguments))
    }
}

fn is_top_level_segment(kind: &ObjectKind) -> bool {
    match kind {
        ObjectKind::Segment {
            segment: Segment::Point(point),
        } => point.owner.is_none(),
        ObjectKind::Segment {
            segment: Segment::Line(line),
        } => line.owner.is_none(),
        ObjectKind::Segment { .. } => true,
        _ => false,
    }
}

fn same_kind(a: &ObjectKind, b: &ObjectKind) -> bool {
    match (a, b) {
        (ObjectKind::Segment { segment: a_segment }, ObjectKind::Segment { segment: b_segment }) => {
            is_top_level_segment(a)
                && is_top_level_segment(b)
                && std::mem::discriminant(a_segment) == std::mem::discriminant(b_segment)
        }
        (ObjectKind::Constraint { constraint: a }, ObjectKind::Constraint { constraint: b }) => {
            std::mem::discriminant(a) == std::mem::discriminant(b)
        }
        _ => std::mem::discriminant(a) == std::mem::discriminant(b),
    }
}

fn ctor_construction(ctor: &SegmentCtor) -> Option<bool> {
    match ctor {
        SegmentCtor::Point(_) => None,
        SegmentCtor::Line(line) => line.construction,
        SegmentCtor::Arc(arc) => arc.construction,
        SegmentCtor::Circle(circle) => circle.construction,
        SegmentCtor::ControlPointSpline(spline) => spline.construction,
    }
}

fn segment_construction(segment: &Segment) -> bool {
    match segment {
        Segment::Point(_) => false,
        Segment::Line(line) => line.construction,
        Segment::Arc(arc) => arc.construction,
        Segment::Circle(circle) => circle.construction,
        Segment::ControlPointSpline(spline) => spline.construction,
    }
}
