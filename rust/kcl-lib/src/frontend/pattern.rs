use std::collections::BTreeMap;

use super::mirror::mirror_array;
use super::mirror::mirror_call;
use super::mirror::mirror_point_ids;
use super::*;

mod generator;
mod materialize;
mod preview;
mod references;
pub(super) mod source;

impl FrontendState {
    pub async fn pattern_segments(
        &mut self,
        ctx: &ExecutorContext,
        _version: Version,
        sketch: ObjectId,
        segments: Vec<ObjectId>,
        guide: ObjectId,
        count: u32,
    ) -> ExecResult<(SourceDelta, SceneGraphDelta)> {
        let mut next = self.clone();
        let (mut program, sketch_ref) = next
            .prepare_pattern(sketch, segments, guide, count)
            .map_err(KclErrorWithOutputs::no_outputs)?;
        let result = next
            .execute_after_add_constraint(ctx, sketch, sketch_ref, &mut program)
            .await?;
        generator::ensure_pattern_scene(&result.1)?;
        *self = next;
        Ok(result)
    }

    fn pattern_anchor(&self, id: ObjectId) -> Result<ObjectId, KclError> {
        Ok(match self.mirror_segment(id)? {
            Segment::Point(_) => id,
            Segment::Line(line) => line.start,
            Segment::Arc(arc) => arc.start,
            Segment::Circle(circle) => circle.center,
            Segment::ControlPointSpline(spline) => *spline
                .controls
                .first()
                .ok_or_else(|| KclError::refactor("Pattern spline has no control points".to_owned()))?,
        })
    }

    pub(super) fn add_pattern_mate(
        &mut self,
        sketch: ObjectId,
        mate: kcl_api::PatternMate,
        program: &mut ast::Node<ast::Program>,
    ) -> Result<AstNodeRef, KclError> {
        let guide = self.mirror_segment_reference(mate.guide, program)?;
        let input = mate
            .input
            .into_iter()
            .map(|id| self.mirror_segment_reference(id, program))
            .collect::<Result<Vec<_>, _>>()?;
        let fraction = mate
            .fraction
            .into_iter()
            .map(|n| {
                ast::Expr::Literal(BoxNode::new(ast::Node::no_src(ast::Literal::from(
                    ast::NumericLiteral {
                        value: f64::from(n),
                        suffix: NumericSuffix::None,
                        raw: n.to_string(),
                        digest: None,
                    },
                ))))
            })
            .collect();
        self.mutate_ast(
            program,
            sketch,
            AstMutateCommand::AddSketchBlockExprStmt {
                expr: mirror_call(
                    "patternMate",
                    Some(mirror_array(input)),
                    vec![("guide", guide), ("fraction", mirror_array(fraction))],
                ),
            },
        )
        .map(|(reference, _)| reference)
    }
}

fn pattern_guide_start(guide: &Segment) -> Result<ObjectId, KclError> {
    match guide {
        Segment::Line(line) => Ok(line.start),
        Segment::Arc(arc) => Ok(arc.start),
        Segment::Circle(circle) => Ok(circle.start),
        _ => Err(KclError::refactor(
            "Pattern guide must be a line, arc, or circle".to_owned(),
        )),
    }
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum TransformKey {
    Reflection(ObjectId),
    Guide(ObjectId, u32, u32, bool),
}
type PointMapping = BTreeMap<Option<ObjectId>, Vec<Option<ObjectId>>>;

impl FrontendState {
    fn point_transform_mappings(&self, constraint: &Constraint) -> Result<Vec<(TransformKey, PointMapping)>, KclError> {
        if let Constraint::Mirror(mirror) = constraint {
            let mapping = self
                .mirror_point_mapping(mirror)?
                .into_iter()
                .map(|(id, mates)| (Some(id), mates.into_iter().map(Some).collect()))
                .collect();
            return Ok(vec![(TransformKey::Reflection(mirror.axis), mapping)]);
        }
        let (rows, guide, fraction) = match constraint {
            Constraint::Pattern(pattern) => (pattern.input.clone(), pattern.guide, None),
            Constraint::PatternMate(mate) => (vec![mate.input.to_vec()], mate.guide, Some(mate.fraction)),
            _ => return Ok(Vec::new()),
        };
        let count = rows.first().map_or(0, Vec::len);
        let circle = matches!(self.mirror_segment(guide)?, Segment::Circle(_));
        let divisions = if circle { count } else { count.saturating_sub(1) };
        let mut result = Vec::new();
        for index in 1..count {
            let [mut numerator, mut denominator] = fraction.unwrap_or([index as u32, divisions as u32]);
            let (mut a, mut b) = (numerator, denominator);
            while b != 0 {
                (a, b) = (b, a % b);
            }
            numerator = numerator.checked_div(a).unwrap_or(numerator);
            denominator = denominator.checked_div(a).unwrap_or(denominator);
            let mut forward = PointMapping::new();
            let mut reverse = PointMapping::new();
            for row in &rows {
                let Some((&source, &mate)) = row.first().zip(row.get(index)) else {
                    continue;
                };
                let source_points = mirror_point_ids(source, self.mirror_segment(source)?);
                let mate_points = mirror_point_ids(mate, self.mirror_segment(mate)?);
                if source_points.len() != mate_points.len() {
                    return Err(KclError::refactor("Pattern pair has mismatched geometry".to_owned()));
                }
                for (source, mate) in source_points.into_iter().zip(mate_points) {
                    forward.entry(Some(source)).or_default().push(Some(mate));
                    reverse.entry(Some(mate)).or_default().push(Some(source));
                }
            }
            if let Some(center) = match self.mirror_segment(guide)? {
                Segment::Arc(arc) => Some(arc.center),
                Segment::Circle(circle) => Some(circle.center),
                _ => None,
            } {
                forward.entry(Some(center)).or_default().push(Some(center));
                reverse.entry(Some(center)).or_default().push(Some(center));
            }
            if numerator == denominator {
                let ends = match self.mirror_segment(guide)? {
                    Segment::Line(line) => Some([line.start, line.end]),
                    Segment::Arc(arc) => Some([arc.start, arc.end]),
                    _ => None,
                };
                if let Some([start, end]) = ends {
                    forward.entry(Some(start)).or_default().push(Some(end));
                    reverse.entry(Some(end)).or_default().push(Some(start));
                }
            }
            result.push((TransformKey::Guide(guide, numerator, denominator, false), forward));
            let inverse = if circle {
                TransformKey::Guide(guide, denominator - numerator, denominator, false)
            } else {
                TransformKey::Guide(guide, numerator, denominator, true)
            };
            result.push((inverse, reverse));
        }
        Ok(result)
    }
    pub(super) fn preserve_transform_joints(
        &mut self,
        new_ast: &mut ast::Node<ast::Program>,
        sketch: ObjectId,
        breaking: &AhashIndexSet<ObjectId>,
        deleted: &AhashIndexSet<ObjectId>,
        deleted_constraints: &AhashIndexSet<ObjectId>,
    ) -> Result<(), KclError> {
        if breaking.is_empty() {
            return Ok(());
        }
        let Some(Object {
            kind: ObjectKind::Sketch(sketch_object),
            ..
        }) = self.scene_graph.objects.get(sketch.0)
        else {
            return Err(KclError::refactor("Pattern sketch not found".to_owned()));
        };
        let mut before = CoincidentPointGroups::default();
        let mut retained = CoincidentPointGroups::default();
        let mut mappings = BTreeMap::<TransformKey, PointMapping>::new();
        let mut affected = HashSet::new();
        for id in &sketch_object.constraints {
            let Some(Object {
                kind: ObjectKind::Constraint { constraint },
                ..
            }) = self.scene_graph.objects.get(id.0)
            else {
                continue;
            };
            if let Constraint::Coincident(coincident) = constraint {
                if deleted_constraints.contains(id) {
                    continue;
                }
                let points = coincident
                    .segments
                    .iter()
                    .map(|point| match point {
                        ConstraintSegment::Origin(_) => Some(None),
                        ConstraintSegment::Segment(id) if matches!(self.mirror_segment(*id), Ok(Segment::Point(_))) => {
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
                continue;
            }
            if let Constraint::Pattern(pattern) = constraint
                && let Some(source) = pattern.input.first().and_then(|row| row.first()).copied()
            {
                let anchor = Some(self.pattern_anchor(source)?);
                let start = Some(pattern_guide_start(self.mirror_segment(pattern.guide)?)?);
                before.join([anchor, start]);
                if breaking.contains(id) {
                    affected.extend([anchor, start]);
                } else {
                    retained.join(
                        [anchor, start]
                            .into_iter()
                            .filter(|point| point.is_none_or(|point| !self.segment_will_be_deleted(point, deleted))),
                    );
                }
            }
            for (key, mapping) in self.point_transform_mappings(constraint)? {
                let combined = mappings.entry(key).or_default();
                for (point, mates) in mapping {
                    before.representative(point);
                    if breaking.contains(id) {
                        affected.insert(point);
                        affected.extend(mates.iter().copied());
                    }
                    combined.entry(point).or_default().extend(mates);
                }
            }
        }
        // Each map is one directed transform. An inverse must never share its map.
        loop {
            let groups = before.groups();
            let mut changed = false;
            for mapping in mappings.values() {
                for group in &groups {
                    changed |= before.join(
                        group
                            .iter()
                            .flat_map(|id| mapping.get(id).into_iter().flatten().copied()),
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
            let survivors = group
                .into_iter()
                .filter(|id| id.is_none_or(|id| !self.segment_will_be_deleted(id, deleted)))
                .collect::<Vec<_>>();
            let roots = survivors
                .iter()
                .map(|id| retained.representative(*id))
                .collect::<HashSet<_>>();
            if roots.len() < 2 {
                continue;
            }
            let inputs = survivors
                .iter()
                .map(|id| match id {
                    Some(id) => self.point_id_to_ast_reference(*id, new_ast),
                    None => Ok(ast_name_expr("ORIGIN".to_owned())),
                })
                .collect::<Result<Vec<_>, _>>()?;
            self.mutate_ast(
                new_ast,
                sketch,
                AstMutateCommand::AddSketchBlockExprStmt {
                    expr: create_coincident_ast(inputs),
                },
            )?;
            retained.join(survivors);
        }
        Ok(())
    }
}

#[derive(Default)]
struct CoincidentPointGroups {
    parents: HashMap<Option<ObjectId>, Option<ObjectId>>,
}

impl CoincidentPointGroups {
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

    fn groups(&mut self) -> Vec<Vec<Option<ObjectId>>> {
        let mut points = self.parents.keys().copied().collect::<Vec<_>>();
        points.sort_unstable();
        let mut groups = BTreeMap::<_, Vec<_>>::new();
        for point in points {
            groups.entry(self.representative(point)).or_default().push(point);
        }
        groups.into_values().collect()
    }
}

#[cfg(test)]
mod tests;
