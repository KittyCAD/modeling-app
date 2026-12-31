use ezpz::CircleSide;
use ezpz::Constraint as Equation;
use ezpz::LineSide;
use ezpz::datatypes::AngleKind;
use ezpz::datatypes::inputs::DatumCircle;
use ezpz::datatypes::inputs::DatumDistance;
use kcl_api::ConstraintSegment::Origin;
use kcl_api::ConstraintSegment::Segment as Id;

use super::*;
use crate::execution::AngleSector;
use crate::execution::exec_ast::angle_sector_rays;
use crate::execution::exec_ast::remap_angle_for_representative_rays;
use crate::execution::exec_ast::representative_angle_endpoint_index;
use crate::std::constraints::reflect_point_across_line;
use crate::std::utils::intersect_lines_2d;
use crate::std::utils::vec2_add;
use crate::std::utils::vec2_cross;
use crate::std::utils::vec2_dot;
use crate::std::utils::vec2_len;
use crate::std::utils::vec2_scale;
use crate::std::utils::vec2_sub;

pub(super) fn push_variable(input: &mut SketchSolveInput, value: f64) -> Result<ezpz::Id, KclError> {
    if !value.is_finite() {
        return Err(KclError::refactor("Expected a finite sketch coordinate.".to_owned()));
    }
    let id = ezpz::Id::try_from(input.initial_guesses.len())
        .map_err(|_| KclError::refactor("Too many sketch variables.".to_owned()))?;
    input.initial_guesses.push((id, value));
    Ok(id)
}

fn hidden_point(input: &mut SketchSolveInput, [x, y]: [f64; 2]) -> Result<DatumPoint, KclError> {
    Ok(DatumPoint::new_xy(push_variable(input, x)?, push_variable(input, y)?))
}

fn fixed_origin(input: &mut SketchSolveInput, result: &mut Vec<Equation>) -> Result<DatumPoint, KclError> {
    let origin = hidden_point(input, [0.0, 0.0])?;
    result.extend([Equation::Fixed(origin.x_id, 0.0), Equation::Fixed(origin.y_id, 0.0)]);
    Ok(origin)
}

fn guess(input: &SketchSolveInput, id: ezpz::Id) -> Result<f64, KclError> {
    input
        .initial_guesses
        .get(id as usize)
        .map(|&(_, value)| value)
        .ok_or_else(|| KclError::refactor(format!("Missing sketch variable {id}.")))
}

fn position(input: &SketchSolveInput, p: DatumPoint) -> Result<[f64; 2], KclError> {
    Ok([guess(input, p.x_id)?, guess(input, p.y_id)?])
}

#[derive(Clone, Copy)]
struct Circular {
    center: DatumPoint,
    start: DatumPoint,
    end: Option<DatumPoint>,
}

impl Circular {
    // A circular constraint uses the supporting circle of an arc. Its endpoints
    // stay on that circle even if another constraint changes the radius.
    fn constrain(
        self,
        input: &mut SketchSolveInput,
        result: &mut Vec<Equation>,
        shared_radius: Option<DatumDistance>,
    ) -> Result<DatumCircle, KclError> {
        let radius = match shared_radius {
            Some(radius) => radius,
            None => {
                let delta = vec2_sub(position(input, self.start)?, position(input, self.center)?);
                DatumDistance::new(push_variable(input, vec2_len(delta))?)
            }
        };
        result.push(Equation::DistanceVar(self.start, self.center, radius));
        if let Some(end) = self.end {
            result.push(Equation::DistanceVar(end, self.center, radius));
        }
        Ok(DatumCircle {
            center: self.center,
            radius,
        })
    }
}

enum Operand {
    Point(DatumPoint),
    Line(DatumLineSegment),
    Circular(Circular),
}

fn tangent(input: &mut SketchSolveInput, result: &mut Vec<Equation>, a: Operand, b: Operand) -> Result<(), KclError> {
    // Select the side once when the constraint is added. The resulting
    // equation keeps that side through subsequent solves and drags.
    let tangent = match (a, b) {
        (Operand::Line(line), Operand::Circular(c)) | (Operand::Circular(c), Operand::Line(line)) => {
            let circle = c.constrain(input, result, None)?;
            let start = position(input, line.p0)?;
            let direction = vec2_sub(position(input, line.p1)?, start);
            let offset = vec2_sub(position(input, circle.center)?, start);
            let side = if vec2_cross(direction, offset) >= 0.0 {
                LineSide::Left
            } else {
                LineSide::Right
            };
            Equation::LineTangentToCircle(line, circle, side)
        }
        (Operand::Circular(a), Operand::Circular(b)) => {
            let a = a.constrain(input, result, None)?;
            let b = b.constrain(input, result, None)?;
            let separation = vec2_len(vec2_sub(position(input, a.center)?, position(input, b.center)?));
            let (r0, r1) = (guess(input, a.radius.id)?, guess(input, b.radius.id)?);
            let interior = ((r0 - r1).abs() - separation).abs();
            let exterior = (r0 + r1 - separation).abs();
            let side = if interior < exterior {
                CircleSide::Interior
            } else {
                CircleSide::Exterior
            };
            Equation::CircleTangentToCircle(a, b, side)
        }
        _ => {
            return Err(KclError::refactor(
                "Tangency requires an arc or circle and a line, arc or circle.".to_owned(),
            ));
        }
    };
    result.push(tangent);
    Ok(())
}

// The projection is a variable so it can follow either end of the line.
fn project_onto_line(
    input: &mut SketchSolveInput,
    result: &mut Vec<Equation>,
    p: DatumPoint,
    line: DatumLineSegment,
) -> Result<DatumPoint, KclError> {
    let start = position(input, line.p0)?;
    let direction = vec2_sub(position(input, line.p1)?, start);
    let squared = vec2_dot(direction, direction);
    if squared == 0.0 {
        return Err(KclError::refactor(
            "Distance requires a non-zero length line.".to_owned(),
        ));
    }
    let t = vec2_dot(vec2_sub(position(input, p)?, start), direction) / squared;
    let support = hidden_point(input, vec2_add(start, vec2_scale(direction, t)))?;
    result.extend([
        Equation::PointLineDistance(support, line, 0.0),
        Equation::LinesAtAngle(DatumLineSegment::new(p, support), line, AngleKind::Perpendicular),
    ]);
    Ok(support)
}

fn distance(
    input: &mut SketchSolveInput,
    result: &mut Vec<Equation>,
    a: Operand,
    b: Operand,
    n: f64,
) -> Result<(), KclError> {
    use Operand::Circular;
    use Operand::Line;
    use Operand::Point;
    fn spacer(
        input: &mut SketchSolveInput,
        result: &mut Vec<Equation>,
        center: DatumPoint,
        radius: f64,
    ) -> Result<DatumCircle, KclError> {
        let id = push_variable(input, radius)?;
        result.push(Equation::Fixed(id, radius));
        Ok(DatumCircle {
            center,
            radius: DatumDistance::new(id),
        })
    }
    match (a, b) {
        (Point(p), Point(q)) => result.push(Equation::Distance(p, q, n)),
        (Line(a), Line(b)) => {
            result.push(Equation::LinesAtAngle(a, b, AngleKind::Parallel));
            let projection = project_onto_line(input, result, a.p0, b)?;
            result.push(Equation::Distance(a.p0, projection, n));
        }
        (Point(p), Line(line)) | (Line(line), Point(p)) => {
            let projection = project_onto_line(input, result, p, line)?;
            result.push(Equation::Distance(p, projection, n));
        }
        (Circular(a), Circular(b)) => {
            let a = a.constrain(input, result, None)?;
            let b = b.constrain(input, result, None)?;
            // Seed the spacer between the centers, on the intended tangency branch.
            let start = position(input, a.center)?;
            let delta = vec2_sub(position(input, b.center)?, start);
            let separation = vec2_len(delta);
            let direction = if separation <= f64::EPSILON {
                [1.0, 0.0]
            } else {
                [delta[0] / separation, delta[1] / separation]
            };
            let offset = guess(input, a.radius.id)? + n / 2.0;
            let center = hidden_point(input, vec2_add(start, vec2_scale(direction, offset)))?;
            let middle = spacer(input, result, center, n / 2.0)?;
            result.extend([
                Equation::PointLineDistance(center, DatumLineSegment::new(a.center, b.center), 0.0),
                Equation::CircleTangentToCircle(a, middle, CircleSide::Exterior),
                Equation::CircleTangentToCircle(middle, b, CircleSide::Exterior),
            ]);
        }
        (Circular(c), other) | (other, Circular(c)) => {
            let p = match other {
                Point(p) => p,
                Line(line) => project_onto_line(input, result, c.center, line)?,
                Circular(_) => return Err(KclError::refactor("Expected a point or line.".to_owned())),
            };
            let target = c.constrain(input, result, None)?;
            let middle = spacer(input, result, p, n)?;
            result.push(Equation::CircleTangentToCircle(middle, target, CircleSide::Exterior));
        }
    }
    Ok(())
}

fn angle_equations(
    input: &mut SketchSolveInput,
    angle: &Angle,
    first: DatumLineSegment,
    second: DatumLineSegment,
) -> Result<Vec<Equation>, KclError> {
    let value = angle.angle.value;
    if !value.is_finite() {
        return Err(KclError::refactor("Expected a finite angle.".to_owned()));
    }
    let desired = match angle.angle.units {
        NumericSuffix::Deg => ezpz::datatypes::Angle::from_degrees(value),
        NumericSuffix::Rad => ezpz::datatypes::Angle::from_radians(value),
        NumericSuffix::None => match input.angle_units {
            kcl_api::UnitAngle::Degrees => ezpz::datatypes::Angle::from_degrees(value),
            kcl_api::UnitAngle::Radians => ezpz::datatypes::Angle::from_radians(value),
        },
        _ => {
            return Err(KclError::refactor(
                "Expected an angle in degrees or radians.".to_owned(),
            ));
        }
    };
    let inverse = angle.inverse.unwrap_or(false);
    let sector = match angle.sector {
        None if !inverse => return Ok(vec![Equation::LinesAtAngle(first, second, AngleKind::Other(desired))]),
        Some(1) => AngleSector::One,
        Some(2) => AngleSector::Two,
        Some(3) => AngleSector::Three,
        Some(4) => AngleSector::Four,
        _ => return Err(KclError::refactor("Expected an angle sector from 1 to 4.".to_owned())),
    };
    let a = (position(input, first.p0)?, position(input, first.p1)?);
    let b = (position(input, second.p0)?, position(input, second.p1)?);
    let vertex = intersect_lines_2d(a, b)
        .ok_or_else(|| KclError::refactor("An angle dimension requires non-parallel lines.".to_owned()))?;
    let (i, dir_a) = representative_angle_endpoint_index(a, vertex, SourceRange::default())?;
    let (j, dir_b) = representative_angle_endpoint_index(b, vertex, SourceRange::default())?;
    let p = if i == 0 { first.p0 } else { first.p1 };
    let q = if j == 0 { second.p0 } else { second.p1 };
    let rays = angle_sector_rays(sector, inverse);
    let angle = remap_angle_for_representative_rays(rays, [dir_a, dir_b], desired);
    let vertex = hidden_point(input, vertex)?;
    Ok(vec![
        Equation::PointLineDistance(vertex, first, 0.0),
        Equation::PointLineDistance(vertex, second, 0.0),
        Equation::PointsAtAngle(vertex, p, q, AngleKind::Other(angle)),
    ])
}

fn symmetric(
    input: &mut SketchSolveInput,
    result: &mut Vec<Equation>,
    axis: DatumLineSegment,
    first: Operand,
    second: Operand,
) -> Result<(), KclError> {
    match (first, second) {
        (Operand::Point(p), Operand::Point(q)) => result.push(Equation::Symmetric(axis, p, q)),
        (Operand::Line(a), Operand::Line(b)) => {
            // Reflect the support line without forcing the segments to have equal lengths.
            let start = position(input, axis.p0)?;
            let end = position(input, axis.p1)?;
            let mut reflected = |p| {
                let initial = reflect_point_across_line(position(input, p)?, start, end);
                hidden_point(input, initial)
            };
            let mirror = DatumLineSegment::new(reflected(a.p0)?, reflected(a.p1)?);
            result.extend([
                Equation::Symmetric(axis, a.p0, mirror.p0),
                Equation::Symmetric(axis, a.p1, mirror.p1),
                Equation::LinesAtAngle(mirror, b, AngleKind::Parallel),
                Equation::PointLineDistance(b.p0, mirror, 0.0),
            ]);
        }
        (Operand::Circular(a), Operand::Circular(b)) if a.end.is_some() == b.end.is_some() => {
            result.push(Equation::Symmetric(axis, a.center, b.center));
            let circle = a.constrain(input, result, None)?;
            b.constrain(input, result, Some(circle.radius))?;
        }
        _ => {
            return Err(KclError::refactor(
                "Symmetry requires two segments of the same type.".to_owned(),
            ));
        }
    }
    Ok(())
}

/// Resolve the selected objects against the active sketch's solver variables.
pub(super) fn equations(
    graph: &SceneGraph,
    input: &mut SketchSolveInput,
    constraint: &Constraint,
) -> Result<Vec<Equation>, KclError> {
    let segment = |id: ObjectId| match graph.objects.get(id.0).map(|object| &object.kind) {
        Some(ObjectKind::Segment { segment }) => Ok(segment),
        _ => Err(KclError::refactor(format!("Expected a sketch segment at {id:?}."))),
    };
    let variables: HashMap<_, _> = input.point_variables().iter().copied().collect();
    let point = |id: ObjectId| match variables.get(&id) {
        Some([Some(x), Some(y)]) => Ok(DatumPoint::new_xy(*x, *y)),
        _ => Err(KclError::refactor(format!(
            "Expected two sketch variables for point {id:?}."
        ))),
    };
    let line = |id| match segment(id)? {
        Segment::Line(line) => Ok(DatumLineSegment::new(point(line.start)?, point(line.end)?)),
        _ => Err(KclError::refactor(format!("Expected a line at {id:?}."))),
    };
    let arc = |a: &kcl_api::Arc| -> Result<_, KclError> {
        Ok(SolverArc::from_solver_points(
            point(a.center)?,
            point(a.start)?,
            point(a.end)?,
            a.direction,
        ))
    };
    let circular = |id| match segment(id)? {
        Segment::Arc(a) => Ok(Circular {
            center: point(a.center)?,
            start: point(a.start)?,
            end: Some(point(a.end)?),
        }),
        Segment::Circle(c) => Ok(Circular {
            center: point(c.center)?,
            start: point(c.start)?,
            end: None,
        }),
        _ => Err(KclError::refactor("Expected a circle or arc.".to_owned())),
    };
    let operand = |id| -> Result<_, KclError> {
        Ok(match segment(id)? {
            Segment::Point(_) => Operand::Point(point(id)?),
            Segment::Line(_) => Operand::Line(line(id)?),
            Segment::Arc(_) | Segment::Circle(_) => Operand::Circular(circular(id)?),
            Segment::ControlPointSpline(_) => {
                return Err(KclError::refactor(
                    "Constrain a point or edge of the spline.".to_owned(),
                ));
            }
        })
    };
    let units = input.units();
    let length = |n: Number| {
        let value = number_value_in_default_length_units(n, units);
        if !value.is_finite() || (suffix_length_unit(n.units).is_none() && n.units != NumericSuffix::None) {
            return Err(KclError::refactor("Expected a finite length.".to_owned()));
        }
        Ok(value)
    };
    let mut result = Vec::new();
    match constraint {
        Constraint::Horizontal(Horizontal::Line { line: id }) => result.push(Equation::Horizontal(line(*id)?)),
        Constraint::Vertical(Vertical::Line { line: id }) => result.push(Equation::Vertical(line(*id)?)),
        Constraint::Coincident(Coincident { segments: points })
        | Constraint::Horizontal(Horizontal::Points { points })
        | Constraint::Vertical(Vertical::Points { points }) => {
            if let Constraint::Coincident(_) = constraint
                && let &[Id(a), Id(b)] = points.as_slice()
            {
                let (p, body) = match (segment(a)?, segment(b)?) {
                    (Segment::Line(_), Segment::Line(_)) => {
                        let (first, second) = (line(a)?, line(b)?);
                        return Ok(vec![
                            Equation::LinesAtAngle(first, second, AngleKind::Parallel),
                            Equation::PointLineDistance(second.p0, first, 0.0),
                        ]);
                    }
                    (Segment::Point(_), _) => (a, b),
                    _ => (b, a),
                };
                let target = match segment(body)? {
                    Segment::Line(_) => Some(BodyDragConstraint::Line(line(body)?)),
                    Segment::Arc(a) => Some(BodyDragConstraint::Arc(arc(a)?)),
                    Segment::Circle(c) => Some(BodyDragConstraint::Circle {
                        center: point(c.center)?,
                        start: point(c.start)?,
                    }),
                    _ => None,
                };
                if let Some(target) = target {
                    return Ok(vec![target.with_cursor(point(p)?)]);
                }
            }
            let mut fixed = None;
            let mut movable = Vec::new();
            for &item in points {
                let position = match item {
                    Origin(_) => [0.0, 0.0],
                    Id(id) if variables.get(&id) == Some(&[None, None]) => {
                        let Segment::Point(p) = segment(id)? else {
                            return Err(KclError::refactor("Expected a point.".to_owned()));
                        };
                        [length(p.position.x)?, length(p.position.y)?]
                    }
                    Id(id) => {
                        movable.push(point(id)?);
                        continue;
                    }
                };
                if fixed.replace(position).is_some() {
                    return Err(KclError::refactor("Expected at most one fixed point.".to_owned()));
                }
            }
            // Align every variable point to a fixed location, or to the first variable point.
            if let Some([x, y]) = fixed {
                for p in movable {
                    if !matches!(constraint, Constraint::Horizontal(_)) {
                        result.push(Equation::Fixed(p.x_id, x));
                    }
                    if !matches!(constraint, Constraint::Vertical(_)) {
                        result.push(Equation::Fixed(p.y_id, y));
                    }
                }
            } else if let Some((&first, rest)) = movable.split_first() {
                for &p in rest {
                    result.push(match constraint {
                        Constraint::Horizontal(_) => Equation::VerticalDistance(p, first, 0.0),
                        Constraint::Vertical(_) => Equation::HorizontalDistance(p, first, 0.0),
                        _ => Equation::PointsCoincident(first, p),
                    });
                }
            }
        }
        Constraint::Fixed(fixed) => {
            for item in &fixed.points {
                let p = point(item.point)?;
                result.push(Equation::Fixed(p.x_id, length(item.position.x)?));
                result.push(Equation::Fixed(p.y_id, length(item.position.y)?));
            }
        }
        Constraint::LinesEqualLength(LinesEqualLength { lines }) | Constraint::Parallel(Parallel { lines }) => {
            if let Some((&first, rest)) = lines.split_first() {
                let anchor = line(first)?;
                for &id in rest {
                    result.push(if matches!(constraint, Constraint::Parallel(_)) {
                        Equation::LinesAtAngle(anchor, line(id)?, AngleKind::Parallel)
                    } else {
                        Equation::LinesEqualLength(anchor, line(id)?)
                    });
                }
            }
        }
        Constraint::Perpendicular(Perpendicular { lines }) | Constraint::Angle(Angle { lines, .. }) => {
            let &[a, b] = lines.as_slice() else {
                return Err(KclError::refactor("Expected two lines.".to_owned()));
            };
            if let Constraint::Angle(angle) = constraint {
                return angle_equations(input, angle, line(a)?, line(b)?);
            }
            result.push(Equation::LinesAtAngle(line(a)?, line(b)?, AngleKind::Perpendicular));
        }
        Constraint::Distance(d) => {
            let n = length(d.distance)?;
            let (a, b) = match *d.segments.as_slice() {
                [Id(a), Id(b)] => (operand(a)?, operand(b)?),
                [Id(id), Origin(_)] | [Origin(_), Id(id)] => {
                    (operand(id)?, Operand::Point(fixed_origin(input, &mut result)?))
                }
                _ => return Err(KclError::refactor("Expected two objects for distance.".to_owned())),
            };
            distance(input, &mut result, a, b, n)?;
        }
        Constraint::HorizontalDistance(d) | Constraint::VerticalDistance(d) => {
            let n = length(d.distance)?;
            // KCL measures the second point relative to the first. ezpz subtracts in the opposite order.
            let horizontal = matches!(constraint, Constraint::HorizontalDistance(_));
            let axis = |p: DatumPoint| if horizontal { p.x_id } else { p.y_id };
            result.push(match *d.segments.as_slice() {
                [Id(a), Id(b)] if horizontal => Equation::HorizontalDistance(point(b)?, point(a)?, n),
                [Id(a), Id(b)] => Equation::VerticalDistance(point(b)?, point(a)?, n),
                [Id(id), Origin(_)] => Equation::Fixed(axis(point(id)?), -n),
                [Origin(_), Id(id)] => Equation::Fixed(axis(point(id)?), n),
                _ => {
                    return Err(KclError::refactor(
                        "Expected two variable points for this distance.".to_owned(),
                    ));
                }
            });
        }
        Constraint::Midpoint(midpoint) => {
            let p = match midpoint.point {
                Id(id) => point(id)?,
                Origin(_) => fixed_origin(input, &mut result)?,
            };
            match segment(midpoint.segment)? {
                Segment::Line(_) => result.push(Equation::Midpoint(line(midpoint.segment)?, p)),
                Segment::Arc(a) => result.extend(arc(a)?.point_bisects_constraints(p)),
                _ => return Err(KclError::refactor("Expected a line or arc for midpoint.".to_owned())),
            }
        }
        Constraint::Radius(Radius { arc: id, radius: n, .. })
        | Constraint::Diameter(Diameter {
            arc: id, diameter: n, ..
        }) => {
            let radius = if matches!(constraint, Constraint::Diameter(_)) {
                length(*n)? / 2.0
            } else {
                length(*n)?
            };
            match segment(*id)? {
                Segment::Arc(a) => result.push(arc(a)?.radius_constraint(radius)),
                Segment::Circle(_) => {
                    let c = circular(*id)?.constrain(input, &mut result, None)?;
                    result.push(Equation::CircleRadius(c, radius));
                }
                _ => return Err(KclError::refactor("Expected a circle or arc.".to_owned())),
            }
        }
        Constraint::EqualRadius(equal) => {
            if equal.input.len() < 2 {
                return Err(KclError::refactor("Expected at least two circles or arcs.".to_owned()));
            }
            let mut shared_radius = None;
            for &id in &equal.input {
                let circle = circular(id)?.constrain(input, &mut result, shared_radius)?;
                shared_radius = Some(circle.radius);
            }
        }
        Constraint::Symmetric(s) => {
            let &[a, b] = s.input.as_slice() else {
                return Err(KclError::refactor("Expected two segments for symmetry.".to_owned()));
            };
            symmetric(input, &mut result, line(s.axis)?, operand(a)?, operand(b)?)?;
        }
        Constraint::Tangent(t) => {
            let &[a, b] = t.input.as_slice() else {
                return Err(KclError::refactor("Expected two segments for tangency.".to_owned()));
            };
            tangent(input, &mut result, operand(a)?, operand(b)?)?;
        }
    }
    if result.is_empty() {
        return Err(KclError::refactor(
            "Not enough sketch objects for this constraint.".to_owned(),
        ));
    }
    Ok(result)
}
