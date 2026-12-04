use std::collections::BTreeMap;
use std::collections::BTreeSet;

use kcl_api::PatternMate;
use kcl_api::SketchPattern;

use super::*;

const MAX_INSTANCES: usize = 100;

#[derive(Debug, Clone, Default)]
pub(crate) struct GuidePatternCache {
    points: BTreeMap<ObjectId, [SketchVarId; 2]>,
    guides: BTreeMap<(ObjectId, u32), GuideSupport>,
    quarters: Vec<QuarterSeed>,
    auxiliaries: Vec<AuxiliarySeed>,
    mates: Vec<MateSeed>,
    pub(crate) constraints: BTreeSet<usize>,
}

#[derive(Debug, Clone)]
struct GuideSupport {
    start: DatumPoint,
    kind: GuideKind,
    mapping: GuideMapping,
}

#[derive(Debug, Clone, Copy)]
enum GuideKind {
    Line,
    Circle,
    Arc { direction: kcl_api::ArcDirection },
}

#[derive(Debug, Clone)]
enum GuideMapping {
    Line {
        anchors: Vec<DatumPoint>,
    },
    Curve {
        center: DatumPoint,
        anchors: Vec<DatumPoint>,
        quarters: Vec<DatumPoint>,
    },
}

#[derive(Debug, Clone, Copy)]
struct QuarterSeed {
    center: DatumPoint,
    ray: DatumPoint,
    quarter: DatumPoint,
    middle: DatumPoint,
}

#[derive(Debug, Clone, Copy)]
enum AuxiliarySeed {
    Offset {
        point: DatumPoint,
        center: DatumPoint,
        offset: [f64; 2],
    },
    ReflectX {
        point: DatumPoint,
        center: DatumPoint,
        source: DatumPoint,
    },
}

#[derive(Debug, Clone, Copy)]
struct MateSeed {
    key: (ObjectId, u32),
    index: u32,
    source: DatumPoint,
    mate: DatumPoint,
    middle: Option<DatumPoint>,
    source_anchor: Option<DatumPoint>,
}

fn error(range: crate::SourceRange, message: impl Into<String>) -> KclError {
    KclError::new_semantic(KclErrorDetails::new(message.into(), vec![range]))
}

fn segment<'a>(value: &'a KclValue, range: crate::SourceRange, name: &str) -> Result<&'a UnsolvedSegment, KclError> {
    let KclValue::Segment { value } = value else {
        return Err(error(range, format!("{name}() requires sketch elements")));
    };
    let SegmentRepr::Unsolved { segment } = &value.repr else {
        return Err(error(
            range,
            format!("{name}() requires elements from the current sketch block"),
        ));
    };
    Ok(segment)
}

fn points(segment: &UnsolvedSegment) -> Vec<(ObjectId, &[UnsolvedExpr; 2])> {
    match &segment.kind {
        UnsolvedSegmentKind::Point { position, .. } => vec![(segment.object_id, position)],
        UnsolvedSegmentKind::Line {
            start,
            end,
            start_object_id,
            end_object_id,
            ..
        } => {
            vec![(*start_object_id, start), (*end_object_id, end)]
        }
        UnsolvedSegmentKind::Arc {
            start,
            end,
            center,
            start_object_id,
            end_object_id,
            center_object_id,
            ..
        } => {
            vec![
                (*start_object_id, start),
                (*end_object_id, end),
                (*center_object_id, center),
            ]
        }
        UnsolvedSegmentKind::Circle {
            start,
            center,
            start_object_id,
            center_object_id,
            ..
        } => {
            vec![(*start_object_id, start), (*center_object_id, center)]
        }
        UnsolvedSegmentKind::ControlPointSpline {
            controls,
            control_object_ids,
            ..
        } => control_object_ids.iter().copied().zip(controls).collect(),
    }
}

fn anchor(segment: &UnsolvedSegment, range: crate::SourceRange) -> Result<(ObjectId, &[UnsolvedExpr; 2]), KclError> {
    if let UnsolvedSegmentKind::Circle {
        center,
        center_object_id,
        ..
    } = &segment.kind
    {
        return Ok((*center_object_id, center));
    }
    points(segment)
        .into_iter()
        .next()
        .ok_or_else(|| error(range, "Pattern source has no anchor point"))
}

fn validate_pair(source: &UnsolvedSegment, mate: &UnsolvedSegment, range: crate::SourceRange) -> Result<(), KclError> {
    if source.object_id == mate.object_id {
        return Err(error(range, "Pattern source and mate must be distinct elements"));
    }
    if std::mem::discriminant(&source.kind) != std::mem::discriminant(&mate.kind) {
        return Err(error(range, "Pattern pairs must contain elements of the same kind"));
    }
    match (&source.kind, &mate.kind) {
        (UnsolvedSegmentKind::Arc { direction: a, .. }, UnsolvedSegmentKind::Arc { direction: b, .. }) if a != b => {
            return Err(error(range, "Pattern arc pairs must have the same direction"));
        }
        (
            UnsolvedSegmentKind::ControlPointSpline {
                controls: a,
                degree: a_degree,
                ..
            },
            UnsolvedSegmentKind::ControlPointSpline {
                controls: b,
                degree: b_degree,
                ..
            },
        ) if a.len() != b.len() || a_degree != b_degree => {
            return Err(error(
                range,
                "Pattern spline pairs must have the same degree and number of controls",
            ));
        }
        _ => {}
    }
    Ok(())
}

fn sources(args: &Args, exec_state: &mut ExecState) -> Result<Vec<KclValue>, KclError> {
    let input: Vec<KclValue> = args.get_unlabeled_kw_arg(
        "input",
        &RuntimeType::Array(Box::new(RuntimeType::segment()), ArrayLen::Minimum(1)),
        exec_state,
    )?;
    let mut seen = BTreeSet::new();
    for value in &input {
        let item = segment(value, args.source_range, "pattern")?;
        if !seen.insert(item.object_id) {
            return Err(error(
                args.source_range,
                "A sketch element may only occur once in a pattern",
            ));
        }
    }
    Ok(input)
}

fn guide(value: &KclValue, range: crate::SourceRange) -> Result<&UnsolvedSegment, KclError> {
    let guide = segment(value, range, "pattern")?;
    if !matches!(
        guide.kind,
        UnsolvedSegmentKind::Line { .. } | UnsolvedSegmentKind::Arc { .. } | UnsolvedSegmentKind::Circle { .. }
    ) {
        return Err(error(range, "A pattern guide must be a line, arc, or circle"));
    }
    Ok(guide)
}

fn is_circle(guide: &UnsolvedSegment) -> bool {
    matches!(guide.kind, UnsolvedSegmentKind::Circle { .. })
}

fn guide_start(guide: &UnsolvedSegment) -> Option<(ObjectId, &[UnsolvedExpr; 2])> {
    match &guide.kind {
        UnsolvedSegmentKind::Line {
            start, start_object_id, ..
        }
        | UnsolvedSegmentKind::Arc {
            start, start_object_id, ..
        }
        | UnsolvedSegmentKind::Circle {
            start, start_object_id, ..
        } => Some((*start_object_id, start)),
        _ => None,
    }
}

fn seed_sources(
    rows: &[Vec<KclValue>],
    offset: [f64; 2],
    exec_state: &mut ExecState,
    range: crate::SourceRange,
) -> Result<(), KclError> {
    let solver_unit = exec_state.length_unit();
    let mut updated = BTreeSet::new();
    for row in rows {
        let source = segment(&row[0], range, "pattern")?;
        for (_, position) in points(source) {
            for (coordinate, offset) in position.iter().zip(offset) {
                let UnsolvedExpr::Unknown(id) = coordinate else {
                    continue;
                };
                if !updated.insert(id.0) {
                    continue;
                }
                let sketch = exec_state
                    .sketch_block_mut()
                    .ok_or_else(|| error(range, "Patterns require a sketch block"))?;
                let Some(KclValue::SketchVar { value }) = sketch.sketch_vars.get_mut(id.0) else {
                    return Err(error(range, "Pattern source coordinate has no sketch variable"));
                };
                let unit = value
                    .ty
                    .as_length()
                    .ok_or_else(|| error(range, "Pattern source coordinates must be lengths"))?;
                value.initial_value += solver_unit.convert_to(unit, offset);
            }
        }
    }
    Ok(())
}

fn arc(
    center: DatumPoint,
    start: DatumPoint,
    end: DatumPoint,
    direction: kcl_api::ArcDirection,
    range: crate::SourceRange,
) -> Result<SolverArc, KclError> {
    let vars = |point: DatumPoint| [SketchVarId(point.x_id as usize), SketchVarId(point.y_id as usize)];
    SolverArc::new(vars(center), vars(start), vars(end), direction, range)
}

struct Lowerer {
    range: crate::SourceRange,
    constraints: Vec<SolverConstraint>,
    source_anchor: Option<DatumPoint>,
}

impl Lowerer {
    fn new(args: &Args) -> Self {
        Self {
            range: args.source_range,
            constraints: Vec::new(),
            source_anchor: None,
        }
    }

    fn point(
        &self,
        id: ObjectId,
        expr: &[UnsolvedExpr; 2],
        exec_state: &mut ExecState,
    ) -> Result<DatumPoint, KclError> {
        if let Some(point) = exec_state
            .sketch_block_mut()
            .and_then(|sketch| sketch.guide_pattern_cache.points.get(&id).copied())
        {
            return datum_point(point, self.range);
        }
        let point = point_exprs_as_solver_vars(expr, exec_state, self.range, "pattern")?;
        exec_state
            .sketch_block_mut()
            .ok_or_else(|| error(self.range, "Patterns require a sketch block"))?
            .guide_pattern_cache
            .points
            .insert(id, point);
        datum_point(point, self.range)
    }

    fn initial(&self, point: DatumPoint, exec_state: &mut ExecState) -> Result<[f64; 2], KclError> {
        let vars = exec_state
            .sketch_block_mut()
            .ok_or_else(|| error(self.range, "Patterns require a sketch block"))?
            .sketch_vars
            .clone();
        point_initial_position(
            &vars,
            [SketchVarId(point.x_id as usize), SketchVarId(point.y_id as usize)],
            exec_state,
            self.range,
        )
    }

    fn hidden(&self, position: [f64; 2], exec_state: &mut ExecState) -> Result<DatumPoint, KclError> {
        datum_point(create_hidden_point(exec_state, position, self.range)?, self.range)
    }

    fn fixed_axis(
        &mut self,
        center: DatumPoint,
        center_initial: [f64; 2],
        offset: [f64; 2],
        exec_state: &mut ExecState,
    ) -> Result<DatumLineSegment, KclError> {
        let end = self.hidden(
            [center_initial[0] + offset[0], center_initial[1] + offset[1]],
            exec_state,
        )?;
        self.constraints.extend([
            SolverConstraint::HorizontalDistance(end, center, offset[0]),
            SolverConstraint::VerticalDistance(end, center, offset[1]),
        ]);
        exec_state
            .sketch_block_mut()
            .ok_or_else(|| error(self.range, "Patterns require a sketch block"))?
            .guide_pattern_cache
            .auxiliaries
            .push(AuxiliarySeed::Offset {
                point: end,
                center,
                offset,
            });
        Ok(DatumLineSegment::new(center, end))
    }

    fn quarter_turn(
        &mut self,
        center: DatumPoint,
        ray: DatumPoint,
        exec_state: &mut ExecState,
    ) -> Result<DatumPoint, KclError> {
        let c = self.initial(center, exec_state)?;
        let s = self.initial(ray, exec_state)?;
        let quarter = self.hidden([c[0] + c[1] - s[1], c[1] + s[0] - c[0]], exec_state)?;
        let middle = self.hidden([(c[0] + c[1]) / 2.0, (c[1] + s[0]) / 2.0], exec_state)?;
        self.constraints.extend([
            SolverConstraint::Midpoint(
                DatumLineSegment::new(quarter, DatumPoint::new_xy(ray.y_id, center.x_id)),
                middle,
            ),
            SolverConstraint::Midpoint(
                DatumLineSegment::new(center, DatumPoint::new_xy(center.y_id, ray.x_id)),
                middle,
            ),
        ]);
        exec_state
            .sketch_block_mut()
            .ok_or_else(|| error(self.range, "Patterns require a sketch block"))?
            .guide_pattern_cache
            .quarters
            .push(QuarterSeed {
                center,
                ray,
                quarter,
                middle,
            });
        Ok(quarter)
    }

    fn support(
        &mut self,
        guide: &UnsolvedSegment,
        divisions: u32,
        exec_state: &mut ExecState,
    ) -> Result<GuideSupport, KclError> {
        let key = (guide.object_id, divisions);
        if let Some(support) = exec_state
            .sketch_block_mut()
            .and_then(|sketch| sketch.guide_pattern_cache.guides.get(&key).cloned())
        {
            return Ok(support);
        }
        let support = match &guide.kind {
            UnsolvedSegmentKind::Line {
                start,
                end,
                start_object_id,
                end_object_id,
                ..
            } => {
                let start = self.point(*start_object_id, start, exec_state)?;
                let end = self.point(*end_object_id, end, exec_state)?;
                let a = self.initial(start, exec_state)?;
                let b = self.initial(end, exec_state)?;
                if libm::hypot(b[0] - a[0], b[1] - a[1]) <= 0.0 {
                    return Err(error(self.range, "A pattern line guide must have nonzero length"));
                }
                let mut anchors = vec![start];
                for index in 1..divisions {
                    let fraction = f64::from(index) / f64::from(divisions);
                    anchors.push(self.hidden(
                        [a[0] + fraction * (b[0] - a[0]), a[1] + fraction * (b[1] - a[1])],
                        exec_state,
                    )?);
                }
                anchors.push(end);
                for index in 1..divisions as usize {
                    self.constraints.push(SolverConstraint::Midpoint(
                        DatumLineSegment::new(anchors[index - 1], anchors[index + 1]),
                        anchors[index],
                    ));
                }
                GuideSupport {
                    start,
                    kind: GuideKind::Line,
                    mapping: GuideMapping::Line { anchors },
                }
            }
            UnsolvedSegmentKind::Circle {
                start,
                center,
                start_object_id,
                center_object_id,
                ..
            } => {
                let start = self.point(*start_object_id, start, exec_state)?;
                let center = self.point(*center_object_id, center, exec_state)?;
                let a = self.initial(start, exec_state)?;
                let c = self.initial(center, exec_state)?;
                if libm::hypot(a[0] - c[0], a[1] - c[1]) <= 0.0 {
                    return Err(error(self.range, "A pattern circle guide must have nonzero radius"));
                }
                let base = self.fixed_axis(center, c, [1.0, 0.0], exec_state)?;
                let reflected = self.hidden([a[0], 2.0 * c[1] - a[1]], exec_state)?;
                self.constraints
                    .push(SolverConstraint::Symmetric(base, start, reflected));
                exec_state
                    .sketch_block_mut()
                    .ok_or_else(|| error(self.range, "Patterns require a sketch block"))?
                    .guide_pattern_cache
                    .auxiliaries
                    .push(AuxiliarySeed::ReflectX {
                        point: reflected,
                        center,
                        source: start,
                    });
                let radius = libm::hypot(a[0] - c[0], a[1] - c[1]);
                let phase = libm::atan2(a[1] - c[1], a[0] - c[0]);
                let mut anchors = vec![start];
                for index in 1..divisions {
                    let half = std::f64::consts::PI * f64::from(index) / f64::from(divisions);
                    let half_axis = self.fixed_axis(center, c, [libm::cos(half), libm::sin(half)], exec_state)?;
                    let point = self.hidden(
                        [
                            c[0] + radius * libm::cos(phase + 2.0 * half),
                            c[1] + radius * libm::sin(phase + 2.0 * half),
                        ],
                        exec_state,
                    )?;
                    self.constraints
                        .push(SolverConstraint::Symmetric(half_axis, reflected, point));
                    anchors.push(point);
                }
                let quarters = anchors
                    .iter()
                    .copied()
                    .map(|point| self.quarter_turn(center, point, exec_state))
                    .collect::<Result<Vec<_>, _>>()?;
                GuideSupport {
                    start,
                    kind: GuideKind::Circle,
                    mapping: GuideMapping::Curve {
                        center,
                        anchors,
                        quarters,
                    },
                }
            }
            UnsolvedSegmentKind::Arc {
                start,
                end,
                center,
                start_object_id,
                end_object_id,
                center_object_id,
                direction,
                ..
            } => {
                let start = self.point(*start_object_id, start, exec_state)?;
                let end = self.point(*end_object_id, end, exec_state)?;
                let center = self.point(*center_object_id, center, exec_state)?;
                let a = self.initial(start, exec_state)?;
                let b = self.initial(end, exec_state)?;
                let c = self.initial(center, exec_state)?;
                let radius = libm::hypot(a[0] - c[0], a[1] - c[1]);
                let phase = libm::atan2(a[1] - c[1], a[0] - c[0]);
                let end_phase = libm::atan2(b[1] - c[1], b[0] - c[0]);
                let sweep = if direction.is_ccw() {
                    (end_phase - phase).rem_euclid(std::f64::consts::TAU)
                } else {
                    -(phase - end_phase).rem_euclid(std::f64::consts::TAU)
                };
                if radius <= 0.0 || libm::hypot(b[0] - c[0], b[1] - c[1]) <= 0.0 || sweep.abs() <= 0.0 {
                    return Err(error(
                        self.range,
                        "A pattern arc guide must have nonzero radius and sweep",
                    ));
                }
                let mut anchors = vec![start];
                for index in 1..divisions {
                    let angle = phase + sweep * f64::from(index) / f64::from(divisions);
                    anchors.push(self.hidden(
                        [c[0] + radius * libm::cos(angle), c[1] + radius * libm::sin(angle)],
                        exec_state,
                    )?);
                }
                anchors.push(end);
                let whole = arc(center, start, end, *direction, self.range)?;
                for index in 1..divisions as usize {
                    self.constraints.push(whole.point_coincident_constraint(anchors[index]));
                    self.constraints.push(
                        arc(center, start, anchors[index + 1], *direction, self.range)?
                            .point_coincident_constraint(anchors[index]),
                    );
                    self.constraints.push(SolverConstraint::LinesEqualLength(
                        DatumLineSegment::new(start, anchors[1]),
                        DatumLineSegment::new(anchors[index], anchors[index + 1]),
                    ));
                }
                let quarters = anchors
                    .iter()
                    .copied()
                    .map(|point| self.quarter_turn(center, point, exec_state))
                    .collect::<Result<Vec<_>, _>>()?;
                GuideSupport {
                    start,
                    kind: GuideKind::Arc { direction: *direction },
                    mapping: GuideMapping::Curve {
                        center,
                        anchors,
                        quarters,
                    },
                }
            }
            _ => return Err(error(self.range, "A pattern guide must be a line, arc, or circle")),
        };
        exec_state
            .sketch_block_mut()
            .ok_or_else(|| error(self.range, "Patterns require a sketch block"))?
            .guide_pattern_cache
            .guides
            .insert(key, support.clone());
        Ok(support)
    }

    fn constrain_pair(
        &mut self,
        source: &UnsolvedSegment,
        mate: &UnsolvedSegment,
        guide: &UnsolvedSegment,
        fraction: [u32; 2],
        exec_state: &mut ExecState,
    ) -> Result<(), KclError> {
        validate_pair(source, mate, self.range)?;
        if source.object_id == guide.object_id || mate.object_id == guide.object_id {
            return Err(error(
                self.range,
                "A pattern guide cannot also be one of its patterned elements",
            ));
        }
        let [index, divisions] = fraction;
        if index == 0
            || divisions == 0
            || divisions > MAX_INSTANCES as u32
            || index > divisions
            || (is_circle(guide) && index == divisions)
        {
            return Err(error(
                self.range,
                "Pattern fractions require 1 <= index <= divisions <= 100, with index < divisions for circles",
            ));
        }
        let support = self.support(guide, divisions, exec_state)?;
        for ((source_id, source), (mate_id, mate)) in points(source).into_iter().zip(points(mate)) {
            let source = self.point(source_id, source, exec_state)?;
            let mate = self.point(mate_id, mate, exec_state)?;
            let middle = match &support.mapping {
                GuideMapping::Line { anchors } => {
                    let anchor = anchors[index as usize];
                    let p = self.initial(source, exec_state)?;
                    let q = self.initial(anchor, exec_state)?;
                    let middle = self.hidden([(p[0] + q[0]) / 2.0, (p[1] + q[1]) / 2.0], exec_state)?;
                    self.constraints.extend([
                        SolverConstraint::Midpoint(DatumLineSegment::new(source, anchor), middle),
                        SolverConstraint::Midpoint(DatumLineSegment::new(mate, support.start), middle),
                    ]);
                    Some(middle)
                }
                GuideMapping::Curve {
                    center,
                    anchors,
                    quarters,
                } => {
                    let same = |a: DatumPoint, b: DatumPoint| a.x_id == b.x_id && a.y_id == b.y_id;
                    if same(source, *center) {
                        self.constraints.push(SolverConstraint::PointsCoincident(mate, *center));
                    } else if same(source, support.start)
                        || self.source_anchor.is_some_and(|anchor| same(source, anchor))
                    {
                        self.constraints
                            .push(SolverConstraint::PointsCoincident(mate, anchors[index as usize]));
                    } else {
                        for (source_reference, mate_reference) in [
                            (*center, *center),
                            (support.start, anchors[index as usize]),
                            (quarters[0], quarters[index as usize]),
                        ] {
                            self.constraints.push(SolverConstraint::LinesEqualLength(
                                DatumLineSegment::new(source_reference, source),
                                DatumLineSegment::new(mate_reference, mate),
                            ));
                        }
                    }
                    None
                }
            };
            exec_state
                .sketch_block_mut()
                .ok_or_else(|| error(self.range, "Patterns require a sketch block"))?
                .guide_pattern_cache
                .mates
                .push(MateSeed {
                    key: (guide.object_id, divisions),
                    index,
                    source,
                    mate,
                    middle,
                    source_anchor: self.source_anchor,
                });
        }
        Ok(())
    }

    fn finish(self, constraint: Constraint, exec_state: &mut ExecState, args: &Args) -> Result<KclValue, KclError> {
        let id = exec_state.next_object_id();
        let sketch = exec_state
            .sketch_block_mut()
            .ok_or_else(|| error(self.range, "Patterns require a sketch block"))?;
        let first = sketch.solver_constraints.len();
        sketch
            .guide_pattern_cache
            .constraints
            .extend(first..first + self.constraints.len());
        sketch.solver_constraints.extend(self.constraints);
        sketch.sketch_constraints.push(id);
        track_constraint(id, constraint, exec_state, args);
        Ok(KclValue::none())
    }
}

pub(crate) async fn pattern(exec_state: &mut ExecState, args: Args) -> Result<KclValue, KclError> {
    let sources = sources(&args, exec_state)?;
    let count: TyF64 = args.get_kw_arg("count", &RuntimeType::count(), exec_state)?;
    if !count.n.is_finite() || count.n.fract() != 0.0 || !(2.0..=MAX_INSTANCES as f64).contains(&count.n) {
        return Err(error(
            args.source_range,
            "Pattern count must be an integer from 2 to 100 including the original",
        ));
    }
    let count = count.n as u32;
    let guide_value: KclValue = args.get_kw_arg("guide", &RuntimeType::segment(), exec_state)?;
    let guide = guide(&guide_value, args.source_range)?;
    if sources.iter().any(|value| {
        segment(value, args.source_range, "pattern").is_ok_and(|source| source.object_id == guide.object_id)
    }) {
        return Err(error(
            args.source_range,
            "A pattern guide cannot also be one of its patterned elements",
        ));
    }
    let divisions = if is_circle(guide) { count } else { count - 1 };
    let mut lowerer = Lowerer::new(&args);
    let source = sources
        .first()
        .ok_or_else(|| error(args.source_range, "A pattern needs at least one source"))?;
    let source = segment(source, args.source_range, "pattern")?;
    let (anchor_id, anchor_position) = anchor(source, args.source_range)?;
    let source_anchor = lowerer.point(anchor_id, anchor_position, exec_state)?;
    let (guide_start_id, guide_start_position) =
        guide_start(guide).ok_or_else(|| error(args.source_range, "A pattern guide must be a line, arc, or circle"))?;
    let guide_anchor = lowerer.point(guide_start_id, guide_start_position, exec_state)?;
    let source_initial = lowerer.initial(source_anchor, exec_state)?;
    let guide_initial = lowerer.initial(guide_anchor, exec_state)?;
    let mut rows = sources.iter().cloned().map(|source| vec![source]).collect::<Vec<_>>();
    seed_sources(
        &rows,
        [
            guide_initial[0] - source_initial[0],
            guide_initial[1] - source_initial[1],
        ],
        exec_state,
        args.source_range,
    )?;
    let support = lowerer.support(guide, divisions, exec_state)?;
    if source_anchor.x_id != support.start.x_id || source_anchor.y_id != support.start.y_id {
        lowerer
            .constraints
            .push(SolverConstraint::PointsCoincident(source_anchor, support.start));
    }
    lowerer.source_anchor = Some(source_anchor);
    let source_positions = sources
        .iter()
        .map(|source| {
            points(segment(source, args.source_range, "pattern")?)
                .into_iter()
                .map(|(id, position)| {
                    let point = lowerer.point(id, position, exec_state)?;
                    lowerer.initial(point, exec_state)
                })
                .collect::<Result<Vec<_>, _>>()
        })
        .collect::<Result<Vec<_>, _>>()?;
    let mut instances = vec![generator::segment_array(sources.clone())];
    for index in 1..count {
        let mut instance = Vec::with_capacity(sources.len());
        for (source_index, source) in sources.iter().enumerate() {
            let source = segment(source, args.source_range, "pattern")?;
            let positions =
                generator::positions(&support, index, &source_positions[source_index], &lowerer, exec_state)?;
            let mate = generator::instantiate(source, positions, exec_state, &args).await?;
            lowerer.constrain_pair(
                source,
                segment(&mate, args.source_range, "pattern")?,
                guide,
                [index, divisions],
                exec_state,
            )?;
            rows[source_index].push(mate.clone());
            instance.push(mate);
        }
        instances.push(generator::segment_array(instance));
    }
    let input = rows
        .iter()
        .map(|row| {
            row.iter()
                .map(|value| segment(value, args.source_range, "pattern").map(|segment| segment.object_id))
                .collect::<Result<Vec<_>, _>>()
        })
        .collect::<Result<Vec<_>, _>>()?;
    lowerer.finish(
        Constraint::Pattern(SketchPattern {
            input,
            guide: guide.object_id,
        }),
        exec_state,
        &args,
    )?;
    Ok(KclValue::HomArray {
        value: instances,
        ty: RuntimeType::Array(Box::new(RuntimeType::segment()), ArrayLen::Known(sources.len())),
    })
}

pub(crate) async fn pattern_mate(exec_state: &mut ExecState, args: Args) -> Result<KclValue, KclError> {
    let input: Vec<KclValue> = args.get_unlabeled_kw_arg(
        "input",
        &RuntimeType::Array(Box::new(RuntimeType::segment()), ArrayLen::Known(2)),
        exec_state,
    )?;
    let [source, mate] = input.as_slice() else {
        return Err(error(
            args.source_range,
            "patternMate() requires one source and one mate",
        ));
    };
    let source = segment(source, args.source_range, "patternMate")?;
    let mate = segment(mate, args.source_range, "patternMate")?;
    let guide_value: KclValue = args.get_kw_arg("guide", &RuntimeType::segment(), exec_state)?;
    let guide = guide(&guide_value, args.source_range)?;
    let fraction: [TyF64; 2] = args.get_kw_arg(
        "fraction",
        &RuntimeType::Array(Box::new(RuntimeType::count()), ArrayLen::Known(2)),
        exec_state,
    )?;
    if fraction
        .iter()
        .any(|value| !value.n.is_finite() || value.n < 1.0 || value.n > MAX_INSTANCES as f64 || value.n.fract() != 0.0)
    {
        return Err(error(
            args.source_range,
            "Pattern fractions require integer index and divisions from 1 to 100",
        ));
    }
    let fraction = [fraction[0].n as u32, fraction[1].n as u32];
    let mut lowerer = Lowerer::new(&args);
    // Materialized anchor joints retain the group's exact first-anchor mapping.
    if matches!(
        &guide.kind,
        UnsolvedSegmentKind::Arc { .. } | UnsolvedSegmentKind::Circle { .. }
    ) {
        let (source_id, source_position) = anchor(source, args.source_range)?;
        let (guide_start_id, _) = guide_start(guide)
            .ok_or_else(|| error(args.source_range, "A pattern guide must be a line, arc, or circle"))?;
        if declared_coincident_points(source_id, guide_start_id, exec_state) {
            lowerer.source_anchor = Some(lowerer.point(source_id, source_position, exec_state)?);
        }
    }
    lowerer.constrain_pair(source, mate, guide, fraction, exec_state)?;
    lowerer.finish(
        Constraint::PatternMate(PatternMate {
            input: [source.object_id, mate.object_id],
            guide: guide.object_id,
            fraction,
        }),
        exec_state,
        &args,
    )
}

fn declared_coincident_points(source: ObjectId, target: ObjectId, exec_state: &mut ExecState) -> bool {
    let Some(sketch) = exec_state.sketch_block() else {
        return false;
    };
    let point_ids = sketch
        .needed_by_engine
        .iter()
        .flat_map(points)
        .map(|(id, _)| id)
        .collect::<BTreeSet<_>>();
    let constraints = sketch.sketch_constraints.clone();
    let groups = constraints
        .into_iter()
        .filter_map(|id| {
            let ObjectKind::Constraint {
                constraint: Constraint::Coincident(joint),
            } = &exec_state.scene_object(id)?.kind
            else {
                return None;
            };
            joint
                .segments
                .iter()
                .map(|segment| match segment {
                    ConstraintSegment::Segment(id) if point_ids.contains(id) => Some(Some(*id)),
                    ConstraintSegment::Origin(_) => Some(None),
                    _ => None,
                })
                .collect::<Option<Vec<_>>>()
        })
        .collect::<Vec<_>>();
    let mut connected = BTreeSet::from([Some(source)]);
    loop {
        if connected.contains(&Some(target)) {
            return true;
        }
        let previous = connected.len();
        for group in &groups {
            if group.iter().any(|point| connected.contains(point)) {
                connected.extend(group.iter().copied());
            }
        }
        if connected.len() == previous {
            return false;
        }
    }
}

#[cfg(test)]
mod tests;

mod generator;
mod reseed;
