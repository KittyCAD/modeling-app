use super::*;

#[derive(Clone, Copy)]
struct GuideTransform {
    center: [f64; 2],
    offset: [f64; 2],
    angle: f64,
}

impl GuideTransform {
    fn inverse(self, position: [f64; 2]) -> [f64; 2] {
        let (sin, cos) = libm::sincos(-self.angle);
        let x = position[0] - self.center[0] - self.offset[0];
        let y = position[1] - self.center[1] - self.offset[1];
        [self.center[0] + cos * x - sin * y, self.center[1] + sin * x + cos * y]
    }
}

impl FrontendState {
    pub(super) async fn edit_linked_pattern_members(
        &mut self,
        ctx: &ExecutorContext,
        version: Version,
        sketch: ObjectId,
        segments: &[ExistingSegmentCtor],
    ) -> ExecResult<Option<(SourceDelta, SceneGraphDelta)>> {
        let interactive = self
            .next_drag_anchor_segment_ids
            .as_ref()
            .is_some_and(|ids| !ids.is_empty())
            || self
                .next_segment_drag_anchors
                .as_ref()
                .is_some_and(|anchors| !anchors.is_empty());
        if self.pattern_drag_routed || !interactive {
            return Ok(None);
        }
        let mut guides = AhashIndexSet::default();
        let mut edits = Vec::with_capacity(segments.len());
        for edit in segments {
            let old = self.mirror_segment(edit.id).map_err(KclErrorWithOutputs::no_outputs)?;
            let changed_structure = match (&edit.ctor, old) {
                (SegmentCtor::Line(ctor), Segment::Line(line)) => {
                    ctor.construction.is_some_and(|value| value != line.construction)
                }
                (SegmentCtor::Arc(ctor), Segment::Arc(arc)) => {
                    ctor.construction.is_some_and(|value| value != arc.construction)
                        || ctor.direction.is_some_and(|value| value != arc.direction)
                }
                (SegmentCtor::Circle(ctor), Segment::Circle(circle)) => {
                    ctor.construction.is_some_and(|value| value != circle.construction)
                }
                (SegmentCtor::ControlPointSpline(ctor), Segment::ControlPointSpline(spline)) => {
                    ctor.construction.is_some_and(|value| value != spline.construction)
                        || ctor.points.len() != spline.controls.len()
                }
                _ => false,
            };
            if changed_structure {
                return Ok(None);
            }
            let (id, transforms) = self
                .pattern_drag_source(edit.id, &mut guides)
                .map_err(KclErrorWithOutputs::no_outputs)?;
            let mut ctor = edit.ctor.clone();
            let map = |point: &mut Point2d<Expr>| -> Result<(), KclError> {
                if transforms.is_empty() {
                    return Ok(());
                }
                let mut position = self.pattern_drag_position(point)?;
                for transform in &transforms {
                    position = transform.inverse(position);
                }
                let units = self.default_length_unit().into();
                for (expression, value) in [(&mut point.x, position[0]), (&mut point.y, position[1])] {
                    *expression = match expression {
                        Expr::Number(_) => Expr::Number(Number { value, units }),
                        _ => Expr::Var(Number { value, units }),
                    };
                }
                Ok(())
            };
            match &mut ctor {
                SegmentCtor::Point(ctor) => map(&mut ctor.position),
                SegmentCtor::Line(ctor) => map(&mut ctor.start).and_then(|()| map(&mut ctor.end)),
                SegmentCtor::Arc(ctor) => map(&mut ctor.start)
                    .and_then(|()| map(&mut ctor.end))
                    .and_then(|()| map(&mut ctor.center)),
                SegmentCtor::Circle(ctor) => map(&mut ctor.start).and_then(|()| map(&mut ctor.center)),
                SegmentCtor::ControlPointSpline(ctor) => ctor.points.iter_mut().try_for_each(map),
            }
            .map_err(KclErrorWithOutputs::no_outputs)?;
            edits.push(ExistingSegmentCtor { id, ctor });
        }
        let mut anchors = AhashIndexSet::default();
        for id in self.next_drag_anchor_segment_ids.iter().flatten() {
            anchors.insert(
                self.pattern_drag_source(*id, &mut guides)
                    .map_err(KclErrorWithOutputs::no_outputs)?
                    .0,
            );
        }
        let mut body_anchors = self.next_segment_drag_anchors.clone().unwrap_or_default();
        for anchor in &mut body_anchors {
            let (id, transforms) = self
                .pattern_drag_source(anchor.segment_id, &mut guides)
                .map_err(KclErrorWithOutputs::no_outputs)?;
            let mut position = [
                number_value_in_default_length_units(anchor.target.x, self.default_length_unit()),
                number_value_in_default_length_units(anchor.target.y, self.default_length_unit()),
            ];
            for transform in transforms {
                position = transform.inverse(position);
            }
            anchor.segment_id = id;
            let units = self.default_length_unit().into();
            anchor.target = Point2d {
                x: Number {
                    value: position[0],
                    units,
                },
                y: Number {
                    value: position[1],
                    units,
                },
            };
        }
        if guides.is_empty() {
            return Ok(None);
        }
        anchors.extend(guides);
        let mut next = self.clone();
        next.pattern_drag_routed = true;
        next.next_drag_anchor_segment_ids = Some(anchors);
        next.next_segment_drag_anchors = Some(body_anchors);
        let commit = self.next_edit_commits_solver_solutions.unwrap_or(true);
        let (mut source, mut scene) =
            Box::pin(SketchApi::edit_segments(&mut next, ctx, version, sketch, edits)).await?;
        generator::ensure_pattern_scene(&scene)?;
        next.pattern_drag_routed = false;
        if commit {
            *self = next;
        } else {
            source.text = if self.program.original_file_contents.is_empty() {
                source_from_ast(&self.program.ast)
            } else {
                self.program.original_file_contents.clone()
            };
            for object in &mut scene.new_graph.objects {
                let previous = self.scene_graph.objects.get(object.id.0).ok_or_else(|| {
                    KclErrorWithOutputs::no_outputs(KclError::refactor(
                        "Pattern drag preview changed object identities".to_owned(),
                    ))
                })?;
                object.source = previous.source.clone();
            }
        }
        Ok(Some((source, scene)))
    }

    fn pattern_drag_position(&self, point: &Point2d<Expr>) -> Result<[f64; 2], KclError> {
        let coordinate = |expression: &Expr| match expression {
            Expr::Number(number) | Expr::Var(number) => Ok(number_value_in_default_length_units(
                *number,
                self.default_length_unit(),
            )),
            Expr::Variable(_) => Err(KclError::refactor(
                "Pattern drag coordinates must be numeric".to_owned(),
            )),
        };
        Ok([coordinate(&point.x)?, coordinate(&point.y)?])
    }

    fn pattern_drag_source(
        &self,
        mut id: ObjectId,
        guides: &mut AhashIndexSet<ObjectId>,
    ) -> Result<(ObjectId, Vec<GuideTransform>), KclError> {
        let mut transforms = Vec::new();
        let mut visited = HashSet::new();
        while visited.insert(id) {
            let owner = match self.mirror_segment(id)? {
                Segment::Point(point) => point.owner.unwrap_or(id),
                Segment::Line(line) => line.owner.unwrap_or(id),
                _ => id,
            };
            let mut next = None;
            for object in &self.scene_graph.objects {
                let ObjectKind::Constraint {
                    constraint: Constraint::Pattern(pattern),
                } = &object.kind
                else {
                    continue;
                };
                for row in &pattern.input {
                    if row.contains(&id) || row.contains(&owner) {
                        guides.insert(pattern.guide);
                    }
                    if next.is_some() {
                        continue;
                    }
                    let Some(index) = row
                        .iter()
                        .skip(1)
                        .position(|member| *member == owner)
                        .map(|index| index + 1)
                    else {
                        continue;
                    };
                    let source = row[0];
                    let source = if owner == id {
                        source
                    } else {
                        let copy_points = mirror_point_ids(owner, self.mirror_segment(owner)?);
                        let source_points = mirror_point_ids(source, self.mirror_segment(source)?);
                        if let Some(index) = copy_points.iter().position(|point| *point == id) {
                            *source_points
                                .get(index)
                                .ok_or_else(|| KclError::refactor("Pattern points do not match".to_owned()))?
                        } else if let Segment::Line(line) = self.mirror_segment(id)? {
                            let endpoints =
                                [line.start, line.end].map(|point| copy_points.iter().position(|id| *id == point));
                            self.scene_graph
                                .objects
                                .iter()
                                .find_map(|object| match &object.kind {
                                    ObjectKind::Segment {
                                        segment: Segment::Line(line),
                                    } if line.owner == Some(source)
                                        && endpoints[0].and_then(|index| source_points.get(index)).copied()
                                            == Some(line.start)
                                        && endpoints[1].and_then(|index| source_points.get(index)).copied()
                                            == Some(line.end) =>
                                    {
                                        Some(object.id)
                                    }
                                    _ => None,
                                })
                                .ok_or_else(|| KclError::refactor("Pattern spline edge does not match".to_owned()))?
                        } else {
                            return Err(KclError::refactor("Pattern point does not match its source".to_owned()));
                        }
                    };
                    next = Some((source, self.pattern_drag_transform(pattern, index)?));
                    break;
                }
            }
            let Some((source, transform)) = next else {
                return Ok((id, transforms));
            };
            id = source;
            transforms.push(transform);
        }
        Err(KclError::refactor("Pattern drag has cyclic source geometry".to_owned()))
    }

    fn pattern_drag_transform(
        &self,
        pattern: &kcl_api::SketchPattern,
        index: usize,
    ) -> Result<GuideTransform, KclError> {
        let count = pattern.input.first().map_or(0, Vec::len);
        let guide = self.mirror_segment(pattern.guide)?;
        let mut transform = GuideTransform {
            center: [0.0; 2],
            offset: [0.0; 2],
            angle: 0.0,
        };
        let (start, end, center, direction) = match guide {
            Segment::Line(line) => {
                let start = self.mirror_point_position(line.start)?;
                let end = self.mirror_point_position(line.end)?;
                let fraction = index as f64 / count.saturating_sub(1) as f64;
                transform.offset = [(end[0] - start[0]) * fraction, (end[1] - start[1]) * fraction];
                return Ok(transform);
            }
            Segment::Circle(circle) => {
                transform.center = self.mirror_point_position(circle.center)?;
                transform.angle = std::f64::consts::TAU * index as f64 / count as f64;
                return Ok(transform);
            }
            Segment::Arc(arc) => (arc.start, arc.end, arc.center, arc.direction),
            _ => return Err(KclError::refactor("Invalid pattern guide for dragging".to_owned())),
        };
        transform.center = self.mirror_point_position(center)?;
        let start = self.mirror_point_position(start)?;
        let end = self.mirror_point_position(end)?;
        let from = libm::atan2(start[1] - transform.center[1], start[0] - transform.center[0]);
        let to = libm::atan2(end[1] - transform.center[1], end[0] - transform.center[0]);
        let sweep = if direction.is_ccw() {
            (to - from).rem_euclid(std::f64::consts::TAU)
        } else {
            -(from - to).rem_euclid(std::f64::consts::TAU)
        };
        transform.angle = sweep * index as f64 / count.saturating_sub(1) as f64;
        Ok(transform)
    }

    pub(in crate::frontend) fn pattern_drag_point_ast(&self, point: &Point2d<Expr>) -> anyhow::Result<ast::Expr> {
        if !self.pattern_drag_routed {
            return to_ast_point2d(point);
        }
        let coordinate = |expression: &Expr| -> anyhow::Result<ast::Expr> {
            let (number, variable) = match expression {
                Expr::Number(number) => (number, false),
                Expr::Var(number) => (number, true),
                Expr::Variable(name) => return Ok(ast_name_expr(name.clone())),
            };
            if !number.value.is_finite() {
                anyhow::bail!("Pattern drag coordinates must be finite");
            }
            let literal = ast::NumericLiteral {
                value: number.value,
                suffix: number.units,
                raw: format!("{}{}", number.value, number.units),
                digest: None,
            };
            Ok(if variable {
                ast::Expr::SketchVar(BoxNode::new(ast::Node::no_src(ast::SketchVar {
                    initial: Some(BoxNode::new(ast::Node::no_src(literal))),
                    digest: None,
                })))
            } else {
                ast::Expr::Literal(BoxNode::new(ast::Node::no_src(ast::Literal::from(literal))))
            })
        };
        Ok(mirror_array(vec![coordinate(&point.x)?, coordinate(&point.y)?]))
    }
}
