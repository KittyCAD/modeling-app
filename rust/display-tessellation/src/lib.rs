//! Experimental, GPU-independent display tessellation of B-rep snapshots.
//! Inputs use the engine IR's surfaces, oriented faces and UV trim traces.

mod snapshot;

use snapshot::Curve;
use snapshot::Nurbs;
use snapshot::NurbsCurve;
use snapshot::Plane;
use snapshot::Point;
use snapshot::Snapshot;
use snapshot::Surface;
use snapshot::Uv;
use snapshot::VERSION;

#[cfg(test)]
#[derive(Debug)]
struct FaceRange {
    first_vertex: usize,
    vertex_count: usize,
}

#[derive(Debug)]
struct Mesh {
    positions: Vec<f32>,
    normals: Vec<f32>,
    face_count: usize,
    #[cfg(test)]
    faces: Vec<FaceRange>,
}

fn finite(values: impl IntoIterator<Item = f64>) -> Result<(), String> {
    if values.into_iter().all(f64::is_finite) {
        Ok(())
    } else {
        Err("Non-finite geometry".into())
    }
}

#[derive(Clone, Copy)]
struct KnotAxis<'a> {
    knots: &'a [f64],
    order: usize,
}

impl<'a> KnotAxis<'a> {
    fn new(knots: &'a [f64], count: usize, order: usize) -> Result<Self, String> {
        if order < 2 || order > count || count > 4096 || knots.len() != count + order {
            return Err("Invalid NURBS dimensions".into());
        }
        finite(knots.iter().copied())?;
        if knots.windows(2).any(|w| w[0] > w[1]) {
            return Err("Invalid knot vector".into());
        }
        Ok(Self { knots, order })
    }

    fn count(self) -> usize {
        self.knots.len() - self.order
    }

    fn domain(self) -> [f64; 2] {
        [self.knots[self.order - 1], self.knots[self.count()]]
    }

    fn basis(self, t: f64) -> Result<(usize, Vec<f64>), String> {
        finite([t])?;
        let [start, end] = self.domain();
        let tolerance = 512.0 * f64::EPSILON * libm::fmax(libm::fmax(start.abs(), end.abs()), 1.0);
        if t < start - tolerance || t > end + tolerance {
            return Err(format!("Parameter {t} outside domain [{start}, {end}]"));
        }
        // Native trim evaluation can land a few ulps outside a surface knot domain.
        let t = t.clamp(start, end);
        let knots = self.knots;
        let count = self.count();
        // The right endpoint uses the final span. Interior repeated knots
        // use the span to their right, as in the half-open basis intervals.
        let span = if t == end {
            count - 1
        } else {
            knots[..count].partition_point(|knot| *knot <= t) - 1
        };
        let first = span + 1 - self.order;
        let mut b = vec![0.0; self.order];
        b[self.order - 1] = 1.0;
        for degree in 1..self.order {
            for local in self.order - degree - 1..self.order {
                let i = first + local;
                let left = knots[i + degree] - knots[i];
                let right = knots[i + degree + 1] - knots[i + 1];
                let next = b.get(local + 1).copied().unwrap_or(0.0);
                b[local] = if left > 0.0 {
                    (t - knots[i]) / left * b[local]
                } else {
                    0.0
                } + if right > 0.0 {
                    (knots[i + degree + 1] - t) / right * next
                } else {
                    0.0
                };
            }
        }
        Ok((first, b))
    }
}

fn rational(points: impl IntoIterator<Item = (Point, f64)>) -> Result<Point, String> {
    let mut sum = [0.0; 3];
    let mut weight = 0.0;
    for (p, w) in points {
        finite(p.into_iter().chain([w]))?;
        for k in 0..3 {
            sum[k] += p[k] * w;
        }
        weight += w;
    }
    // Uniform scaling of homogeneous weights does not change the geometry.
    if weight == 0.0 {
        return Err("Singular NURBS weight".into());
    }
    let p = sum.map(|x| x / weight);
    finite(p)?;
    Ok(p)
}

enum SurfaceEvaluation<'a> {
    Plane(&'a Plane),
    Nurbs { nurbs: &'a Nurbs, axes: [KnotAxis<'a>; 2] },
}

impl<'a> SurfaceEvaluation<'a> {
    fn new(surface: &'a Surface) -> Result<Self, String> {
        let nurbs = match surface {
            Surface::Plane { plane } => return Ok(Self::Plane(plane)),
            Surface::Nurbs { nurbs } => nurbs,
        };
        let [nu, nv] = nurbs.num_control_points;
        let [ku, kv] = nurbs.num_knots;
        if nu.checked_mul(nv) != Some(nurbs.control_points.len())
            || ku.checked_add(kv) != Some(nurbs.knot_vector.len())
            || (!nurbs.weights.is_empty() && nurbs.weights.len() != nurbs.control_points.len())
        {
            return Err("Invalid surface control net".into());
        }
        let (u, v) = nurbs.knot_vector.split_at(ku);
        let axes = [
            KnotAxis::new(u, nu, nurbs.order[0])?,
            KnotAxis::new(v, nv, nurbs.order[1])?,
        ];
        Ok(Self::Nurbs { nurbs, axes })
    }

    fn is_planar(&self) -> bool {
        let Self::Nurbs { nurbs, .. } = self else { return true };
        let Some(origin) = nurbs.control_points.first() else {
            return true;
        };
        let Some(a) = nurbs
            .control_points
            .iter()
            .map(|p| std::array::from_fn::<_, 3, _>(|i| p[i] - origin[i]))
            .find(|a| a.iter().map(|x| x * x).sum::<f64>() > 1e-24)
        else {
            return true;
        };
        let normal = nurbs.control_points.iter().find_map(|p| {
            let b: Point = std::array::from_fn(|i| p[i] - origin[i]);
            let n = [
                a[1] * b[2] - a[2] * b[1],
                a[2] * b[0] - a[0] * b[2],
                a[0] * b[1] - a[1] * b[0],
            ];
            let length = n.iter().map(|x| x * x).sum::<f64>().sqrt();
            (length > 1e-18).then(|| n.map(|x| x / length))
        });
        normal.is_none_or(|n| {
            nurbs
                .control_points
                .iter()
                .all(|p| (0..3).map(|i| (p[i] - origin[i]) * n[i]).sum::<f64>().abs() < 1e-10)
        })
    }

    fn normal(&self, uv: Uv) -> Result<Point, String> {
        let (du, dv) = match self {
            Self::Plane(plane) => (plane.x_axis, plane.y_axis),
            Self::Nurbs { axes, .. } => {
                let mut tangents = [[0.0; 3]; 2];
                for (axis, tangent) in tangents.iter_mut().enumerate() {
                    let [min, max] = axes[axis].domain();
                    let step = (max - min) * 1e-6;
                    let mut a = uv;
                    let mut b = uv;
                    a[axis] = libm::fmax(uv[axis] - step, min);
                    b[axis] = libm::fmin(uv[axis] + step, max);
                    let pa = self.evaluate(a)?;
                    let pb = self.evaluate(b)?;
                    *tangent = std::array::from_fn(|k| pb[k] - pa[k]);
                }
                (tangents[0], tangents[1])
            }
        };
        let cross = [
            du[1] * dv[2] - du[2] * dv[1],
            du[2] * dv[0] - du[0] * dv[2],
            du[0] * dv[1] - du[1] * dv[0],
        ];
        let length = cross.iter().map(|x| x * x).sum::<f64>().sqrt();
        if length < 1e-20 {
            return Err("Degenerate surface normal".into());
        }
        Ok(cross.map(|x| x / length))
    }

    fn evaluate(&self, uv: Uv) -> Result<Point, String> {
        match self {
            Self::Plane(plane) => {
                let p = std::array::from_fn(|k| plane.origin[k] + uv[0] * plane.x_axis[k] + uv[1] * plane.y_axis[k]);
                finite(p)?;
                Ok(p)
            }
            Self::Nurbs { nurbs: n, axes } => {
                let nv = n.num_control_points[1];
                let (u_start, u) = axes[0].basis(uv[0])?;
                let (v_start, v) = axes[1].basis(uv[1])?;
                rational(u.iter().enumerate().filter(|(_, b)| **b != 0.0).flat_map(|(i, a)| {
                    v.iter().enumerate().filter(|(_, b)| **b != 0.0).map(move |(j, b)| {
                        let index = (u_start + i) * nv + v_start + j;
                        (
                            n.control_points[index],
                            a * b * n.weights.get(index).copied().unwrap_or(1.0),
                        )
                    })
                }))
            }
        }
    }
}

const MAX_TRIM_SAMPLES: usize = 16_384;

// Bound both a single body and the sum of all preprocessing in a preview.
const PREPROCESSING_WORK_LIMIT: usize = 16_000_000;
#[cfg(target_arch = "wasm32")]
const SCENE_PREPROCESSING_WORK_LIMIT: usize = 2 * PREPROCESSING_WORK_LIMIT;

fn charge_preprocessing(remaining: &mut usize, work: usize) -> Result<(), String> {
    *remaining = remaining
        .checked_sub(work)
        .ok_or("Display preprocessing budget exceeded")?;
    Ok(())
}

impl Curve {
    fn sample_points(&self, interval: [f64; 2], remaining: &mut usize) -> Result<Vec<Uv>, String> {
        let linear = matches!(self, Self::Line { .. })
            || matches!(self, Self::Nurbs { nurbs } if nurbs.order == 2 && nurbs.control_points.len() == 2);
        let segments = if linear { 1 } else { 32 };
        let mut parameters: Vec<f64> = (0..=segments)
            .map(|i| interval[0] + (interval[1] - interval[0]) * i as f64 / segments as f64)
            .collect();
        if let Self::Nurbs { nurbs } = self {
            charge_preprocessing(remaining, nurbs.knot_vector.len())?;
            // Short knot spans can contain whole corners that uniform sampling misses.
            for knots in nurbs.knot_vector.windows(2) {
                for t in [knots[0], (knots[0] + knots[1]) / 2.0] {
                    if t > interval[0] && t < interval[1] {
                        parameters.push(t);
                    }
                }
            }
        }
        parameters.sort_by(f64::total_cmp);
        parameters.dedup();
        if parameters.len() > MAX_TRIM_SAMPLES {
            return Err("Trim sampling budget exceeded".into());
        }
        if let Self::Nurbs { nurbs } = self {
            let axis = nurbs.axis()?;
            charge_preprocessing(remaining, parameters.len().saturating_mul(axis.order.pow(2)))?;
            parameters.into_iter().map(|t| nurbs.evaluate(axis, t)).collect()
        } else {
            parameters.into_iter().map(|t| self.evaluate(t)).collect()
        }
    }

    fn sample(&self, interval: [f64; 2], reverse: bool, remaining: &mut usize) -> Result<Vec<Uv>, String> {
        let sampled;
        let points = if let Self::Polyline { points } = self {
            if points.len() < 2 || points.len() > MAX_TRIM_SAMPLES {
                return Err("Invalid trim sample count".into());
            }
            points
        } else {
            sampled = self.sample_points(interval, remaining)?;
            &sampled
        };
        charge_preprocessing(remaining, points.len())?;
        let mut min = [f64::INFINITY; 2];
        let mut max = [f64::NEG_INFINITY; 2];
        for p in points {
            for k in 0..2 {
                min[k] = libm::fmin(min[k], p[k]);
                max[k] = libm::fmax(max[k], p[k]);
            }
        }
        let tolerance2 = libm::fmax(libm::hypot(max[0] - min[0], max[1] - min[1]) * 1e-4, 1e-12).powi(2);
        let mut keep = vec![false; points.len()];
        let mut stack = vec![(0, points.len() - 1)];
        while let Some((start, end)) = stack.pop() {
            charge_preprocessing(remaining, end - start)?;
            keep[start] = true;
            keep[end] = true;
            let a = points[start];
            let b = points[end];
            let delta = [b[0] - a[0], b[1] - a[1]];
            let length2 = delta[0] * delta[0] + delta[1] * delta[1];
            let mut farthest = (0, tolerance2);
            for (i, p) in points.iter().enumerate().take(end).skip(start + 1) {
                let t = if length2 > 0.0 {
                    (((p[0] - a[0]) * delta[0] + (p[1] - a[1]) * delta[1]) / length2).clamp(0.0, 1.0)
                } else {
                    0.0
                };
                let distance2 = (p[0] - a[0] - t * delta[0]).powi(2) + (p[1] - a[1] - t * delta[1]).powi(2);
                if distance2 > farthest.1 {
                    farthest = (i, distance2);
                }
            }
            if farthest.1 > tolerance2 {
                stack.push((start, farthest.0));
                stack.push((farthest.0, end));
            }
        }
        let mut points: Vec<_> = points
            .iter()
            .copied()
            .zip(keep)
            .filter_map(|(p, keep)| keep.then_some(p))
            .collect();
        if reverse {
            points.reverse();
        }
        // The next trace contributes the shared endpoint.
        points.pop();
        Ok(points)
    }

    fn evaluate(&self, t: f64) -> Result<Uv, String> {
        let p = match self {
            Self::Polyline { .. } => return Err("Trim polyline is already sampled".into()),
            Self::Line { line } => [
                line.origin[0] + t * line.direction[0],
                line.origin[1] + t * line.direction[1],
            ],
            Self::Circle { circle } => {
                let (sin, cos) = libm::sincos(t);
                [
                    circle.origin[0] + circle.radius * (circle.x_axis[0] * cos + circle.y_axis[0] * sin),
                    circle.origin[1] + circle.radius * (circle.x_axis[1] * cos + circle.y_axis[1] * sin),
                ]
            }
            Self::Nurbs { nurbs } => nurbs.evaluate(nurbs.axis()?, t)?,
        };
        finite(p)?;
        Ok(p)
    }
}

impl NurbsCurve {
    fn axis(&self) -> Result<KnotAxis<'_>, String> {
        if !self.weights.is_empty() && self.weights.len() != self.control_points.len() {
            return Err("Invalid curve weights".into());
        }
        finite(self.control_points.iter().flatten().chain(&self.weights).copied())?;
        KnotAxis::new(&self.knot_vector, self.control_points.len(), self.order)
    }

    fn evaluate(&self, axis: KnotAxis<'_>, t: f64) -> Result<Uv, String> {
        let (first, basis) = axis.basis(t)?;
        let p = rational(basis.into_iter().enumerate().filter(|(_, b)| *b != 0.0).map(|(i, b)| {
            let index = first + i;
            let p = self.control_points[index];
            ([p[0], p[1], 0.0], b * self.weights.get(index).copied().unwrap_or(1.0))
        }))?;
        Ok([p[0], p[1]])
    }
}

fn midpoint(a: Uv, b: Uv) -> Uv {
    [(a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0]
}

// Quarter samples catch bends whose midpoint lies on the straight chord.
fn curved_refinement(
    surface: &SurfaceEvaluation<'_>,
    points: &[Uv],
    indices: &[usize],
    minimum: u32,
    remaining: &mut usize,
) -> Result<u32, String> {
    if let SurfaceEvaluation::Nurbs { axes, .. } = surface {
        let evaluation_work = axes[0].order.pow(2) + axes[1].order.pow(2);
        charge_preprocessing(remaining, indices.len().saturating_mul(7 * evaluation_work))?;
    }
    let mut error: f64 = 0.0;
    let mut low = [f64::INFINITY; 3];
    let mut high = [f64::NEG_INFINITY; 3];
    for t in indices.as_chunks::<3>().0 {
        for (a, b) in [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])] {
            let pa = surface.evaluate(points[a])?;
            let pb = surface.evaluate(points[b])?;
            for fraction in [0.0, 0.25, 0.5, 0.75, 1.0] {
                let uv = std::array::from_fn(|i| points[a][i] * (1.0 - fraction) + points[b][i] * fraction);
                let actual = surface.evaluate(uv)?;
                let mut distance = 0.0;
                for i in 0..3 {
                    low[i] = libm::fmin(low[i], actual[i]);
                    high[i] = libm::fmax(high[i], actual[i]);
                    distance += (actual[i] - (pa[i] * (1.0 - fraction) + pb[i] * fraction)).powi(2);
                }
                error = libm::fmax(error, distance.sqrt());
            }
        }
    }
    let scale = (0..3).map(|i| (high[i] - low[i]).powi(2)).sum::<f64>().sqrt();
    // Relative face tolerance keeps this independent of model units. Smooth
    // curve chord error falls approximately fourfold per subdivision level.
    let tolerance = libm::fmax(scale * 0.001, 1e-12);
    let estimated = if error > tolerance {
        (libm::log2(error / tolerance) * 0.5).ceil() as u32
    } else {
        0
    };
    Ok(minimum.max(estimated.min(5)))
}

fn split_triangle(uv: [Uv; 3], axis: usize, knot: f64) -> Vec<[Uv; 3]> {
    let mut triangles = Vec::new();
    for lower in [true, false] {
        let mut polygon = Vec::new();
        for i in 0..3 {
            let a = uv[(i + 2) % 3];
            let b = uv[i];
            let inside_a = if lower { a[axis] <= knot } else { a[axis] >= knot };
            let inside_b = if lower { b[axis] <= knot } else { b[axis] >= knot };
            if inside_a != inside_b {
                let fraction = (knot - a[axis]) / (b[axis] - a[axis]);
                let mut intersection = std::array::from_fn(|i| a[i] + fraction * (b[i] - a[i]));
                intersection[axis] = knot;
                polygon.push(intersection);
            }
            if inside_b {
                polygon.push(b);
            }
        }
        for i in 1..polygon.len().saturating_sub(1) {
            triangles.push([polygon[0], polygon[i], polygon[i + 1]]);
        }
    }
    triangles
}

// A sweep may have hundreds of knots along straight runs. Keep parameter cuts
// only where one of its cross-sections departs from a straight chord.
fn surface_cuts(surface: &SurfaceEvaluation<'_>, remaining: &mut usize) -> Result<[Vec<f64>; 2], String> {
    let SurfaceEvaluation::Nurbs { axes, .. } = surface else {
        return Ok([vec![], vec![]]);
    };
    let domains = axes.map(KnotAxis::domain);
    let evaluation_work = axes[0].order.pow(2) + axes[1].order.pow(2);
    charge_preprocessing(remaining, evaluation_work)?;
    surface.evaluate([domains[0][0], domains[1][0]])?;
    let mut cuts = [vec![], vec![]];
    for axis in 0..2 {
        let [start, end] = domains[axis];
        let other = 1 - axis;
        let [other_start, other_end] = domains[other];
        let mut parameters = Vec::new();
        for span in axes[axis]
            .knots
            .windows(2)
            .filter(|span| span[0] >= start && span[1] <= end && span[0] < span[1])
        {
            for fraction in [0.0, 0.25, 0.5, 0.75] {
                parameters.push(span[0] + (span[1] - span[0]) * fraction);
            }
        }
        parameters.push(end);
        if parameters.len() < 3 {
            continue;
        }
        charge_preprocessing(remaining, parameters.len().saturating_mul(5 * evaluation_work))?;
        let mut points = Vec::new();
        let mut low = [f64::INFINITY; 3];
        let mut high = [f64::NEG_INFINITY; 3];
        for &parameter in &parameters {
            let mut section = [[0.0; 3]; 5];
            for (i, point) in section.iter_mut().enumerate() {
                let mut uv = [0.0; 2];
                uv[axis] = parameter;
                uv[other] = other_start + (other_end - other_start) * i as f64 / 4.0;
                *point = surface.evaluate(uv)?;
                for k in 0..3 {
                    low[k] = libm::fmin(low[k], point[k]);
                    high[k] = libm::fmax(high[k], point[k]);
                }
            }
            points.push(section);
        }
        let scale = (0..3).map(|k| (high[k] - low[k]).powi(2)).sum::<f64>().sqrt();
        let tolerance2 = libm::fmax(scale * 0.001, 1e-12).powi(2);
        let mut keep = vec![false; parameters.len()];
        let mut stack = vec![(0, parameters.len() - 1)];
        while let Some((start, end)) = stack.pop() {
            charge_preprocessing(remaining, (end - start) * 5)?;
            keep[start] = true;
            keep[end] = true;
            let mut farthest = (start, tolerance2);
            for i in start + 1..end {
                for ((&a, &b), &p) in points[start].iter().zip(&points[end]).zip(&points[i]) {
                    let delta: Point = std::array::from_fn(|k| b[k] - a[k]);
                    let length2 = delta.iter().map(|x| x * x).sum::<f64>();
                    let fraction = if length2 > 0.0 {
                        ((0..3).map(|k| (p[k] - a[k]) * delta[k]).sum::<f64>() / length2).clamp(0.0, 1.0)
                    } else {
                        0.0
                    };
                    let distance2 = (0..3).map(|k| (p[k] - a[k] - fraction * delta[k]).powi(2)).sum::<f64>();
                    if distance2 > farthest.1 {
                        farthest = (i, distance2);
                    }
                }
            }
            if farthest.1 > tolerance2 {
                stack.push((start, farthest.0));
                stack.push((farthest.0, end));
            }
        }
        cuts[axis] = parameters
            .into_iter()
            .zip(keep)
            .skip(1)
            .filter_map(|(parameter, keep)| (keep && parameter < end).then_some(parameter))
            .collect();
    }
    Ok(cuts)
}

struct SurfaceSamples<'a> {
    surface: SurfaceEvaluation<'a>,
    cuts: [Vec<f64>; 2],
    triangle_budget: usize,
    vertices: std::collections::HashMap<[u64; 2], (Point, Option<Point>)>,
}

impl SurfaceSamples<'_> {
    // Subdivision shares vertices; spline evaluation and its normal need only run once.
    fn vertex(&mut self, uv: Uv) -> Result<(Point, Option<Point>), String> {
        let key = uv.map(f64::to_bits);
        if let Some(vertex) = self.vertices.get(&key) {
            return Ok(*vertex);
        }
        let vertex = (self.surface.evaluate(uv)?, self.surface.normal(uv).ok());
        if self.vertices.len() < 100_000 {
            self.vertices.insert(key, vertex);
        }
        Ok(vertex)
    }
}

fn triangle(
    samples: &mut SurfaceSamples<'_>,
    uv: [Uv; 3],
    depth: u32,
    reverse: bool,
    circumference_intervals: u32,
    out: &mut Mesh,
) -> Result<(), TessellationError> {
    if out.positions.len() / 9 >= samples.triangle_budget {
        return Err(TessellationError::TriangleBudgetExceeded);
    }
    if depth > 0 {
        let [a, b, c] = uv;
        let (ab, bc, ca) = (midpoint(a, b), midpoint(b, c), midpoint(c, a));
        for t in [[a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]] {
            triangle(samples, t, depth - 1, reverse, circumference_intervals, out)?;
        }
        return Ok(());
    }
    for axis in 0..2 {
        let low = uv.iter().map(|p| p[axis]).fold(f64::INFINITY, libm::fmin);
        let high = uv.iter().map(|p| p[axis]).fold(f64::NEG_INFINITY, libm::fmax);
        let tolerance = 16.0 * f64::EPSILON * libm::fmax(libm::fmax(low.abs(), high.abs()), 1.0);
        let middle = (low + high) / 2.0;
        if let Some(knot) = samples.cuts[axis]
            .iter()
            .copied()
            .filter(|knot| *knot > low + tolerance && *knot < high - tolerance)
            .min_by(|a, b| (a - middle).abs().total_cmp(&(b - middle).abs()))
        {
            for part in split_triangle(uv, axis, knot) {
                triangle(samples, part, 0, reverse, circumference_intervals, out)?;
            }
            return Ok(());
        }
    }
    // Keep circular silhouettes round even when the scene budget selects the
    // coarse fallback. Bisect only along closed parameter directions, rather
    // than multiplying axial subdivisions as uniform refinement would do.
    if let SurfaceEvaluation::Nurbs { nurbs, axes } = &samples.surface {
        let mut best = None;
        let mut largest = 1.0 + 1e-10;
        for (axis, closed) in nurbs.closed.iter().enumerate() {
            if !closed {
                continue;
            }
            let [start, end] = axes[axis].domain();
            let step = (end - start) / f64::from(circumference_intervals.clamp(16, 64));
            if !step.is_finite() || step <= 0.0 {
                continue;
            }
            for (a, b, c) in [(0, 1, 2), (1, 2, 0), (2, 0, 1)] {
                let ratio = (uv[a][axis] - uv[b][axis]).abs() / step;
                if ratio > largest {
                    let m = midpoint(uv[a], uv[b]);
                    if m[axis] == uv[a][axis] || m[axis] == uv[b][axis] {
                        continue;
                    }
                    largest = ratio;
                    best = Some((a, b, c));
                }
            }
        }
        if let Some((a, b, c)) = best {
            let m = midpoint(uv[a], uv[b]);
            triangle(samples, [uv[a], m, uv[c]], 0, reverse, circumference_intervals, out)?;
            triangle(samples, [m, uv[b], uv[c]], 0, reverse, circumference_intervals, out)?;
            return Ok(());
        }
    }
    let mut vertices = [samples.vertex(uv[0])?, samples.vertex(uv[1])?, samples.vertex(uv[2])?];
    if reverse {
        vertices.swap(1, 2);
    }
    let p = vertices.map(|vertex| vertex.0);
    let a: Point = std::array::from_fn(|k| p[1][k] - p[0][k]);
    let b: Point = std::array::from_fn(|k| p[2][k] - p[0][k]);
    let n = [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ];
    let length = n.iter().map(|x| x * x).sum::<f64>().sqrt();
    if length < 1e-20 {
        return Ok(());
    }
    for (vertex, point) in p.into_iter().enumerate() {
        for x in point {
            let f = x as f32;
            if !f.is_finite() {
                return Err("Position exceeds display precision range".into());
            }
            out.positions.push(f);
        }
        let mut normal = match vertices[vertex].1 {
            Some(normal) => normal.map(|x| if reverse { -x } else { x }),
            None => n.map(|x| x / length),
        };
        // Approximate sweep surfaces can briefly double back in parameter space.
        // Keep their derivative normals on the emitted triangle's visible side.
        if (0..3).map(|k| normal[k] * n[k]).sum::<f64>() < 0.0 {
            normal = normal.map(|x| -x);
        }
        out.normals.extend(normal.map(|x| x as f32));
    }
    Ok(())
}

#[derive(Debug, PartialEq, Eq)]
enum TessellationError {
    TriangleBudgetExceeded,
    InvalidGeometry(String),
}

impl From<String> for TessellationError {
    fn from(error: String) -> Self {
        Self::InvalidGeometry(error)
    }
}

impl From<&str> for TessellationError {
    fn from(error: &str) -> Self {
        error.to_owned().into()
    }
}

const MAX_SCENE_TRIANGLES: usize = 200_000;

#[cfg_attr(
    not(any(test, target_arch = "wasm32")),
    expect(dead_code, reason = "Only the Wasm adapter and unit tests call the tessellator")
)]
fn tessellate_body(
    snapshot: &Snapshot,
    refinement: u32,
    body_count: usize,
    max_triangles: usize,
    remaining_triangles: usize,
    remaining: &mut usize,
) -> Result<Mesh, TessellationError> {
    let max_triangles = max_triangles.min(MAX_SCENE_TRIANGLES);
    let share = (max_triangles / body_count.max(1)).min(remaining_triangles);
    let smoothing_budget = share * 3 / 4;
    let allowance = (*remaining).min(PREPROCESSING_WORK_LIMIT);
    let mut body_remaining = allowance;
    let result = match tessellate_limited(
        snapshot,
        refinement,
        smoothing_budget,
        5,
        32,
        share,
        &mut body_remaining,
    ) {
        Err(TessellationError::TriangleBudgetExceeded) if share > 0 => tessellate_limited(
            snapshot,
            refinement,
            0,
            2,
            16,
            remaining_triangles.min(max_triangles),
            &mut body_remaining,
        ),
        result => result,
    };
    *remaining -= allowance - body_remaining;
    result
}

struct TrimTriangulation {
    points: Vec<f64>,
    holes: Vec<usize>,
    indices: std::rc::Rc<[usize]>,
}

thread_local! {
    // Copies of a part and coarse retries can reuse the same UV triangulation.
    static RECENT_TRIMS: std::cell::RefCell<std::collections::VecDeque<TrimTriangulation>> =
        const { std::cell::RefCell::new(std::collections::VecDeque::new()) };
}

fn triangulate_trim(points: &[Uv], holes: Vec<usize>, remaining: &mut usize) -> Result<std::rc::Rc<[usize]>, String> {
    charge_preprocessing(remaining, points.len())?;
    let flat: Vec<f64> = points.iter().flat_map(|point| *point).collect();
    let mut triangulate = |flat: &[f64], holes: &[usize]| {
        // Hole bridging can scan the growing polygon for each hole.
        charge_preprocessing(remaining, points.len().saturating_mul(holes.len()))?;
        earcutr::earcut(flat, holes, 2).map_err(|error| error.to_string())
    };
    if !(256..=4096).contains(&points.len()) || holes.len() < 2 {
        return triangulate(&flat, &holes).map(Into::into);
    }
    RECENT_TRIMS.with(|cache| {
        let mut cache = cache.borrow_mut();
        if let Some(hit) = cache
            .iter()
            .position(|entry| entry.points == flat && entry.holes == holes)
            .and_then(|index| cache.remove(index))
        {
            let indices = hit.indices.clone();
            cache.push_front(hit);
            return Ok(indices);
        }
        let indices: std::rc::Rc<[usize]> = triangulate(&flat, &holes)?.into();
        if cache.len() == 16 {
            cache.pop_back();
        }
        cache.push_front(TrimTriangulation {
            points: flat,
            holes,
            indices: indices.clone(),
        });
        Ok(indices)
    })
}

/// Triangulate UV trim polygons and sample their surface in double precision.
/// Curved patches choose a bounded subdivision level from estimated chord error.
fn tessellate_limited(
    snapshot: &Snapshot,
    refinement: u32,
    smoothing_budget: usize,
    max_subdivision: u32,
    circumference_intervals: u32,
    triangle_budget: usize,
    remaining: &mut usize,
) -> Result<Mesh, TessellationError> {
    if snapshot.version != VERSION || refinement > 5 || snapshot.brep.faces.len() > 10_000 {
        return Err("Unsupported snapshot version or tessellation budget".into());
    }
    let brep = &snapshot.brep;
    let mut out = Mesh {
        positions: vec![],
        normals: vec![],
        face_count: 0,
        #[cfg(test)]
        faces: vec![],
    };
    for face in &brep.faces {
        let surface = SurfaceEvaluation::new(brep.surfaces.get(face.surface.0).ok_or("Missing face surface")?)?;
        // The corners of a periodic UV patch can coincide in 3D. Sampling only
        // those corners collapses cylinders and tubes to zero-area triangles.
        let refinement = match &surface {
            SurfaceEvaluation::Nurbs { nurbs, .. } if nurbs.closed.iter().any(|closed| *closed) => refinement.max(3),
            _ if !surface.is_planar() => refinement.max(2),
            _ => refinement,
        };
        let mut points = Vec::<Uv>::new();
        let mut holes = vec![];
        for (i, &(index, orientation)) in face.loops.iter().enumerate() {
            if orientation != 1 && orientation != -1 {
                return Err("Invalid loop orientation".into());
            }
            let loop_ = brep.loops.get(index).ok_or("Missing trim loop")?;
            if loop_.traces.is_empty() {
                return Err(
                    "UV trim traces are required; 3D-edge-only exports cannot be tessellated by this prototype".into(),
                );
            }
            let mut ring = vec![];
            for trace in &loop_.traces {
                let curve = brep.curves2d.get(trace.curve.0).ok_or("Missing trim curve")?;
                if trace.curve.1 != 1 && trace.curve.1 != -1 {
                    return Err("Invalid trace orientation".into());
                }
                ring.extend(curve.sample(trace.t, trace.curve.1 < 0, remaining)?);
                if points.len() + ring.len() > 100_000 {
                    return Err("Invalid trim polygon size".into());
                }
            }
            if orientation < 0 {
                ring.reverse();
            }
            if ring.len() < 3 {
                return Err("Trim loop has fewer than three points".into());
            }
            if i > 0 {
                holes.push(points.len());
            }
            points.extend(ring);
        }
        if points.len() < 3 || points.len() > 100_000 {
            return Err("Invalid trim polygon size".into());
        }
        let indices = triangulate_trim(&points, holes, remaining)?;
        let refinement = if smoothing_budget == 0 || surface.is_planar() {
            refinement
        } else {
            {
                let desired = curved_refinement(&surface, &points, &indices, refinement, remaining)?;
                // Reserve a share for every face, retaining the existing floor.
                // Extra smoothness must not make previously valid previews fail.
                let share = smoothing_budget / brep.faces.len().max(1);
                let base = indices.len() / 3;
                let mut affordable = refinement;
                while affordable < desired && base.saturating_mul(4usize.pow(affordable + 1)) <= share {
                    affordable += 1;
                }
                affordable
            }
        };
        let mut refinement = refinement.min(max_subdivision.clamp(2, 5));
        if let SurfaceEvaluation::Nurbs { nurbs, .. } = &surface {
            // Cylinders and straight ruled annuli need circumferential
            // samples, but no interior samples along their straight axis.
            let straight_other_axis = (0..2).any(|axis| {
                nurbs.closed[axis] && nurbs.order[1 - axis] == 2 && nurbs.num_control_points[1 - axis] == 2
            });
            if straight_other_axis {
                refinement = 0;
            }
        }
        let first_vertex = out.positions.len() / 3;
        let mut samples = SurfaceSamples {
            cuts: surface_cuts(&surface, remaining)?,
            surface,
            triangle_budget,
            vertices: std::collections::HashMap::new(),
        };
        for t in indices.as_chunks::<3>().0 {
            triangle(
                &mut samples,
                [points[t[0]], points[t[1]], points[t[2]]],
                refinement,
                face.surface.1 < 0,
                circumference_intervals,
                &mut out,
            )?;
        }
        out.face_count += usize::from(out.positions.len() / 3 > first_vertex);
        #[cfg(test)]
        out.faces.push(FaceRange {
            first_vertex,
            vertex_count: out.positions.len() / 3 - first_vertex,
        });
    }
    if !out.positions.iter().chain(&out.normals).all(|value| value.is_finite()) {
        return Err("Geometry exceeds finite display coordinates".into());
    }
    Ok(out)
}

#[cfg(target_arch = "wasm32")]
mod wasm {
    use wasm_bindgen::prelude::*;

    use super::*;

    #[wasm_bindgen]
    pub struct DisplayMesh {
        mesh: Mesh,
    }

    #[wasm_bindgen]
    impl DisplayMesh {
        pub fn positions(&self) -> js_sys::Float32Array {
            js_sys::Float32Array::from(self.mesh.positions.as_slice())
        }
        pub fn normals(&self) -> js_sys::Float32Array {
            js_sys::Float32Array::from(self.mesh.normals.as_slice())
        }
        pub fn face_count(&self) -> usize {
            self.mesh.face_count
        }
    }

    #[wasm_bindgen]
    pub struct PreviewTessellator {
        refinement: u32,
        body_count: usize,
        max_triangles: usize,
        remaining: usize,
    }

    #[wasm_bindgen]
    impl PreviewTessellator {
        #[wasm_bindgen(constructor)]
        pub fn new(refinement: u32, body_count: usize, max_triangles: usize) -> Self {
            Self {
                refinement,
                body_count,
                max_triangles,
                remaining: SCENE_PREPROCESSING_WORK_LIMIT,
            }
        }

        pub fn tessellate(&mut self, json: &str, remaining_triangles: usize) -> Result<DisplayMesh, JsValue> {
            charge_preprocessing(&mut self.remaining, 1).map_err(|message| JsValue::from_str(&message))?;
            let snapshot: Snapshot = serde_json::from_str(json).map_err(|e| JsValue::from_str(&e.to_string()))?;
            tessellate_body(
                &snapshot,
                self.refinement,
                self.body_count,
                self.max_triangles,
                remaining_triangles,
                &mut self.remaining,
            )
            .map(|mesh| DisplayMesh { mesh })
            .map_err(|error| match error {
                TessellationError::TriangleBudgetExceeded => JsValue::from_str("Display triangle budget exceeded"),
                TessellationError::InvalidGeometry(message) => JsValue::from_str(&message),
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use serde::Deserialize;

    use super::*;

    fn tessellate(snapshot: &Snapshot, refinement: u32) -> Result<Mesh, TessellationError> {
        let mut remaining = PREPROCESSING_WORK_LIMIT;
        tessellate_body(
            snapshot,
            refinement,
            1,
            MAX_SCENE_TRIANGLES,
            MAX_SCENE_TRIANGLES,
            &mut remaining,
        )
    }

    fn tessellate_limited(
        snapshot: &Snapshot,
        refinement: u32,
        smoothing_budget: usize,
        max_subdivision: u32,
        circumference_intervals: u32,
        triangle_budget: usize,
    ) -> Result<Mesh, TessellationError> {
        let mut remaining = PREPROCESSING_WORK_LIMIT;
        super::tessellate_limited(
            snapshot,
            refinement,
            smoothing_budget,
            max_subdivision,
            circumference_intervals,
            triangle_budget,
            &mut remaining,
        )
    }

    fn tessellate_with_budget(
        snapshot: &Snapshot,
        refinement: u32,
        smoothing_budget: usize,
    ) -> Result<Mesh, TessellationError> {
        tessellate_limited(snapshot, refinement, smoothing_budget, 5, 32, MAX_SCENE_TRIANGLES)
    }

    fn sample() -> Snapshot {
        serde_json::from_str(include_str!("../fixtures/fixture.json")).unwrap()
    }

    fn evaluate(surface: &Surface, uv: Uv) -> Point {
        SurfaceEvaluation::new(surface).unwrap().evaluate(uv).unwrap()
    }

    fn basis(knots: &[f64], count: usize, order: usize, t: f64) -> Result<Vec<f64>, String> {
        let (first, local) = KnotAxis::new(knots, count, order)?.basis(t)?;
        let mut coefficients = vec![0.0; count];
        coefficients[first..first + local.len()].copy_from_slice(&local);
        Ok(coefficients)
    }

    #[test]
    fn closed_surface_stops_subdividing_adjacent_floats() {
        let mut input = sample();
        let surface = &mut input.brep.surfaces[1];
        let Surface::Nurbs { nurbs } = surface else {
            panic!("Expected NURBS");
        };
        let low = 1e16;
        let high = low + 2.0;
        nurbs.closed[0] = true;
        for knot in &mut nurbs.knot_vector[..nurbs.num_knots[0]] {
            *knot = if *knot == 0.0 { low } else { high };
        }
        let mut samples = SurfaceSamples {
            surface: SurfaceEvaluation::new(surface).unwrap(),
            cuts: [vec![], vec![]],
            triangle_budget: 1,
            vertices: Default::default(),
        };
        let mut mesh = Mesh {
            positions: vec![],
            normals: vec![],
            face_count: 0,
            #[cfg(test)]
            faces: vec![],
        };
        triangle(
            &mut samples,
            [[low, 0.0], [high, 0.0], [low, 1.0]],
            0,
            false,
            16,
            &mut mesh,
        )
        .unwrap();
        assert_eq!(mesh.positions.len(), 9);
    }

    #[test]
    fn planar_hole_preserves_area_and_normals() {
        let mut input = sample();
        input.brep.faces.truncate(1);
        let mesh = tessellate(&input, 2).unwrap();
        let area: f64 = mesh
            .positions
            .as_chunks::<9>()
            .0
            .iter()
            .map(|p| {
                ((p[3] - p[0]) as f64 * (p[7] - p[1]) as f64 - (p[4] - p[1]) as f64 * (p[6] - p[0]) as f64).abs() / 2.0
            })
            .sum();
        assert!((area - 0.96).abs() < 1e-6, "{area}");
        assert!(mesh.normals.as_chunks::<3>().0.iter().all(|n| n[2] > 0.999));
        for p in mesh.positions.as_chunks::<9>().0.iter() {
            let x = (p[0] + p[3] + p[6]) / 3.0 + 2.0;
            let y = (p[1] + p[4] + p[7]) / 3.0;
            assert!(!(x > 0.40001 && x < 0.59999 && y > 0.40001 && y < 0.59999));
        }
    }

    #[test]
    fn narrow_surface_knot_spans_preserve_bends_even_at_coarse_detail() {
        for transpose in [false, true] {
            let mut input = sample();
            input.brep.faces.remove(0);
            input.brep.surfaces[1] = serde_json::from_value(serde_json::json!({
                "type": "nurbs", "nurbs": {
                    "controlPoints": [[0, 0, 0], [0, 0.1, 0], [1, 0, 0], [1, 0.1, 0],
                        [1, 0, 1], [1, 0.1, 1], [0, 0, 1], [0, 0.1, 1], [0, 0, 2], [0, 0.1, 2]],
                    "numControlPoints": [5, 2], "numKnots": [7, 4], "order": [2, 2],
                    "knotVector": [0, 0, 0.49, 0.5, 0.51, 1, 1, 0, 0, 1, 1]
                }
            }))
            .unwrap();
            if transpose {
                let Surface::Nurbs { nurbs } = &mut input.brep.surfaces[1] else {
                    panic!("Expected NURBS")
                };
                let points = &nurbs.control_points;
                nurbs.control_points = (0..2).flat_map(|v| (0..5).map(move |u| points[u * 2 + v])).collect();
                nurbs.num_control_points.swap(0, 1);
                nurbs.num_knots.swap(0, 1);
                nurbs.knot_vector.rotate_left(7);
            }
            for (budget, depth, circumference) in [(150_000, 5, 32), (0, 2, 16)] {
                let mesh = tessellate_limited(&input, 0, budget, depth, circumference, 200_000).unwrap();
                for corner in [[1.0, 0.0, 0.0], [1.0, 0.0, 1.0], [0.0, 0.0, 1.0]] {
                    let distance = mesh
                        .positions
                        .as_chunks::<3>()
                        .0
                        .iter()
                        .map(|point| (0..3).map(|i| (f64::from(point[i]) - corner[i]).powi(2)).sum::<f64>())
                        .fold(f64::INFINITY, libm::fmin)
                        .sqrt();
                    assert!(distance < 1e-5, "Missing bend {corner:?}: {distance}, depth {depth}");
                }
            }
        }
    }

    #[test]
    fn redundant_straight_knots_do_not_multiply_preview_geometry() {
        let mut input = sample();
        input.brep.faces.remove(0);
        let base = tessellate_limited(&input, 0, 0, 2, 16, 200_000).unwrap();
        let Surface::Nurbs { nurbs } = &mut input.brep.surfaces[1] else {
            panic!("Expected NURBS")
        };
        let points = &nurbs.control_points;
        let weights = &nurbs.weights;
        let mut refined_points = Vec::new();
        let mut refined_weights = Vec::new();
        for u in 0..3 {
            for v in 0..=64 {
                refined_points.push(std::array::from_fn(|k| {
                    points[u * 2][k] + (points[u * 2 + 1][k] - points[u * 2][k]) * v as f64 / 64.0
                }));
                refined_weights.push(weights[u * 2]);
            }
        }
        nurbs.control_points = refined_points;
        nurbs.weights = refined_weights;
        nurbs.num_control_points[1] = 65;
        nurbs.num_knots[1] = 67;
        nurbs.knot_vector.truncate(6);
        nurbs.knot_vector.extend([0.0, 0.0]);
        nurbs.knot_vector.extend((1..64).map(|i| i as f64 / 64.0));
        nurbs.knot_vector.extend([1.0, 1.0]);
        let mesh = tessellate_limited(&input, 0, 0, 2, 16, 200_000).unwrap();
        assert!(!mesh.positions.is_empty());
        assert!(
            mesh.positions.len() <= base.positions.len() * 2,
            "Redundant knots must not turn a straight extrusion into a dense grid"
        );
        for point in mesh.positions.as_chunks::<3>().0 {
            assert!((libm::hypotf(point[0] - 1.5, point[1]) - 1.0).abs() < 1e-6);
        }
    }

    #[test]
    fn folded_surface_parameters_do_not_invert_interpolated_normals() {
        let mut input = sample();
        input.brep.faces.remove(0);
        let Surface::Nurbs { nurbs } = &mut input.brep.surfaces[1] else {
            panic!("Expected NURBS")
        };
        let points = &nurbs.control_points;
        let weights = &nurbs.weights;
        nurbs.control_points = (0..3)
            .flat_map(|u| [0.0, 1.0, 0.99, 2.0].map(|z| [points[u * 2][0], points[u * 2][1], z]))
            .collect();
        nurbs.weights = (0..3).flat_map(|u| [weights[u * 2]; 4]).collect();
        nurbs.num_control_points[1] = 4;
        nurbs.num_knots[1] = 6;
        nurbs.knot_vector.truncate(6);
        nurbs.knot_vector.extend([0.0, 0.0, 0.4, 0.5, 1.0, 1.0]);
        for budget in [0, 150_000] {
            let mesh = tessellate_with_budget(&input, 0, budget).unwrap();
            assert!(!mesh.positions.is_empty());
            for (p, normals) in mesh
                .positions
                .as_chunks::<9>()
                .0
                .iter()
                .zip(mesh.normals.as_chunks::<9>().0)
            {
                let a = [p[3] - p[0], p[4] - p[1], p[5] - p[2]];
                let b = [p[6] - p[0], p[7] - p[1], p[8] - p[2]];
                let n = [
                    a[1] * b[2] - a[2] * b[1],
                    a[2] * b[0] - a[0] * b[2],
                    a[0] * b[1] - a[1] * b[0],
                ];
                for normal in normals.as_chunks::<3>().0 {
                    assert!(
                        (0..3).map(|k| normal[k] * n[k]).sum::<f32>() >= 0.0,
                        "A reversed surface derivative must not darken a triangle crossing the fold"
                    );
                }
            }
        }
    }

    #[test]
    fn rational_surface_evaluation_matches_quarter_cylinder() {
        let input = sample();
        let p = evaluate(&input.brep.surfaces[1], [0.5, 0.5]);
        let r = 0.5_f64.sqrt();
        assert!((p[0] - (1.5 + r)).abs() < 1e-12);
        assert!((p[1] - r).abs() < 1e-12);
        assert!((p[2] - 1.0).abs() < 1e-12);
        assert_eq!(evaluate(&input.brep.surfaces[1], [1.0, 1.0]), [1.5, 1.0, 2.0]);
        let normal = SurfaceEvaluation::new(&input.brep.surfaces[1])
            .unwrap()
            .normal([0.5, 0.5])
            .unwrap();
        assert!((normal[0] - r).abs() < 1e-8 && (normal[1] - r).abs() < 1e-8);
        let mesh = tessellate(&input, 3).unwrap();
        for p in mesh.positions[mesh.faces[1].first_vertex * 3..]
            .as_chunks::<3>()
            .0
            .iter()
        {
            let radius = ((p[0] as f64 - 1.5).powi(2) + (p[1] as f64).powi(2)).sqrt();
            assert!((radius - 1.0).abs() < 1e-6);
        }
    }

    #[test]
    fn rejects_missing_traces_and_bad_control_net_without_panicking() {
        let mut input = sample();
        input.brep.loops[0].traces.clear();
        assert!(matches!(
            tessellate(&input, 1),
            Err(TessellationError::InvalidGeometry(message)) if message.contains("UV trim traces")
        ));
        let mut input = sample();
        if let Surface::Nurbs { nurbs } = &mut input.brep.surfaces[1] {
            nurbs.num_knots[0] = usize::MAX;
        }
        assert!(matches!(
            tessellate(&input, 1),
            Err(TessellationError::InvalidGeometry(message)) if message.contains("control net")
        ));
        tessellate(&sample(), 6).unwrap_err();
    }

    #[test]
    fn unclamped_curve_endpoint_preserves_finite_geometry() {
        let curve: Curve = serde_json::from_value(serde_json::json!({
            "type": "nurbs", "nurbs": {
                "controlPoints": [[0, 0.25], [0.1, 0.25], [0.2, 0.25], [0.3, 0.25]],
                "weights": [1e308, 1e308, 1e308, 1e308], "order": 3,
                "knotVector": [-2, -1, 0, 1, 2, 3, 4]
            }
        }))
        .unwrap();
        let point = curve.evaluate(2.0).unwrap();
        assert!(
            (point[0] - 0.25).abs() < 1e-12 && (point[1] - 0.25).abs() < 1e-12,
            "{point:?}"
        );
        assert_eq!(
            basis(&[-2., -1., 0., 1., 2., 3., 4.], 4, 3, 2.).unwrap(),
            vec![0., 0., 0.5, 0.5]
        );
    }

    #[test]
    fn repeated_interior_knot_uses_the_span_to_its_right() {
        let knots = [0., 0., 0., 1., 1., 1., 2., 2., 2.];
        assert_eq!(basis(&knots, 6, 3, 0.5).unwrap(), vec![0.25, 0.5, 0.25, 0., 0., 0.]);
        assert_eq!(basis(&knots, 6, 3, 1.).unwrap(), vec![0., 0., 0., 1., 0., 0.]);
        assert_eq!(basis(&knots, 6, 3, 2.).unwrap(), vec![0., 0., 0., 0., 0., 1.]);
    }

    #[test]
    fn rational_geometry_is_invariant_to_weight_scale() {
        let expected = evaluate(&sample().brep.surfaces[1], [0.5, 0.5]);
        for scale in [1e-20, 1e20] {
            let mut input = sample();
            let Surface::Nurbs { nurbs } = &mut input.brep.surfaces[1] else {
                panic!("Expected NURBS");
            };
            for weight in &mut nurbs.weights {
                *weight *= scale;
            }
            let actual = evaluate(&input.brep.surfaces[1], [0.5, 0.5]);
            for (a, b) in actual.into_iter().zip(expected) {
                assert!((a - b).abs() < 1e-12);
            }
            let curve: Curve = serde_json::from_value(serde_json::json!({
                "type": "nurbs", "nurbs": { "controlPoints": [[0, 0], [1, 1]],
                    "weights": [scale, scale], "order": 2, "knotVector": [0, 0, 1, 1] }
            }))
            .unwrap();
            assert_eq!(curve.evaluate(0.5).unwrap(), [0.5, 0.5]);
        }
        assert!(rational([([1., 1., 1.], 0.)]).unwrap_err().contains("Singular"));
    }

    #[test]
    fn circle_trace_preserves_its_local_axes() {
        let curve: Curve = serde_json::from_str(
            r#"{"type":"circle","circle":{"origin":[2,3],"radius":2,"xAxis":[0,1],"yAxis":[-1,0]}}"#,
        )
        .unwrap();
        assert_eq!(curve.evaluate(0.0).unwrap(), [2.0, 5.0]);
        let p = curve.evaluate(std::f64::consts::FRAC_PI_2).unwrap();
        assert!((p[0] - 0.0).abs() < 1e-12 && (p[1] - 3.0).abs() < 1e-12);
    }

    #[test]
    fn reversed_surface_flips_display_normals() {
        let mut input = sample();
        input.brep.faces.truncate(1);
        input.brep.faces[0].surface.1 = -1;
        let mesh = tessellate(&input, 0).unwrap();
        assert!(mesh.normals.as_chunks::<3>().0.iter().all(|n| n[2] < -0.999));
    }

    #[test]
    fn engine_captures_match_native_surface_samples_and_tessellate() {
        #[derive(Deserialize)]
        struct NativeSample {
            surface: usize,
            uv: Uv,
            position: Point,
        }
        for (input, oracle, faces) in [
            (
                include_str!("../fixtures/sphere-remapped.json"),
                include_str!("../fixtures/sphere-remapped-oracle.json"),
                1,
            ),
            (
                include_str!("../fixtures/arc.json"),
                include_str!("../fixtures/arc-oracle.json"),
                4,
            ),
            (
                include_str!("../fixtures/cylinder.json"),
                include_str!("../fixtures/cylinder-oracle.json"),
                8,
            ),
        ] {
            let snapshot: Snapshot = serde_json::from_str(input).unwrap();
            let oracle: Vec<NativeSample> = serde_json::from_str(oracle).unwrap();
            for sample in oracle {
                let actual = evaluate(&snapshot.brep.surfaces[sample.surface], sample.uv);
                for (actual, expected) in actual.into_iter().zip(sample.position) {
                    assert!((actual - expected).abs() < 1e-10, "{actual} != {expected}");
                }
            }
            let mesh = tessellate(&snapshot, 2).unwrap();
            assert_eq!(mesh.faces.len(), faces);
            assert!(mesh.faces.iter().all(|face| face.vertex_count > 0));
            assert!(mesh.positions.iter().chain(&mesh.normals).all(|x| x.is_finite()));
        }
    }

    #[test]
    fn shell_planes_preserve_trims_beyond_nominal_surface_domain() {
        for fixture in [
            include_str!("../fixtures/shell-plane.json"),
            include_str!("../fixtures/affine-plane.json"),
        ] {
            let scene: serde_json::Value = serde_json::from_str(fixture).unwrap();
            let input: Snapshot = serde_json::from_value(serde_json::json!({
                "version": 1, "brep": scene["bodies"][0]["brep"]
            }))
            .unwrap();
            let mesh = tessellate(&input, 0).unwrap();
            assert_eq!(mesh.faces.len(), input.brep.faces.len());
            assert!(mesh.faces.iter().all(|face| face.vertex_count > 0));
            assert!(
                mesh.positions
                    .iter()
                    .chain(&mesh.normals)
                    .all(|value| value.is_finite())
            );
        }
    }

    #[test]
    fn domain_roundoff_is_clamped_but_real_out_of_bounds_is_rejected() {
        let knots = [1.0, 1.0, 29.284271247461906, 29.284271247461906];
        assert_eq!(basis(&knots, 2, 2, 29.28427124746191).unwrap(), vec![0.0, 1.0]);
        basis(&knots, 2, 2, 29.285).unwrap_err();
        assert_eq!(
            basis(&[80.0, 80.0, 120.0, 120.0], 2, 2, 120.00000000000507).unwrap(),
            vec![0.0, 1.0]
        );
    }

    #[test]
    fn periodic_cylinder_remains_visible_at_coarsest_preview_quality() {
        let mut input = sample();
        input.brep.faces.remove(0);
        for curve in &mut input.brep.curves2d[..4] {
            if let Curve::Line { line } = curve {
                line.origin[0] *= 4.0;
                line.direction[0] *= 4.0;
            }
        }
        let circle = [
            [1., 0.],
            [1., 1.],
            [0., 1.],
            [-1., 1.],
            [-1., 0.],
            [-1., -1.],
            [0., -1.],
            [1., -1.],
            [1., 0.],
        ];
        input.brep.surfaces[1] = Surface::Nurbs {
            nurbs: Box::new(Nurbs {
                closed: [true, false],
                control_points: circle.into_iter().flat_map(|[x, y]| [[x, y, 0.], [x, y, 1.]]).collect(),
                weights: (0..9)
                    .flat_map(|i| [if i % 2 == 0 { 1. } else { 0.5_f64.sqrt() }; 2])
                    .collect(),
                knot_vector: vec![0., 0., 0., 1., 1., 2., 2., 3., 3., 4., 4., 4., 0., 0., 1., 1.],
                num_control_points: [9, 2],
                num_knots: [12, 4],
                order: [3, 2],
            }),
        };
        let mesh = tessellate(&input, 0).unwrap();
        assert!(!mesh.positions.is_empty());
        for point in mesh.positions.as_chunks::<3>().0 {
            assert!((libm::hypotf(point[0], point[1]) - 1.).abs() < 1e-6);
        }
        assert!(mesh.positions.as_chunks::<3>().0.iter().any(|p| p[0] < -0.99));
        assert!(mesh.positions.as_chunks::<3>().0.iter().any(|p| p[1] < -0.99));
        // Exercise the exact budget fallback that previously produced a square.
        let coarse = tessellate_limited(&input, 0, 0, 2, 32, 200_000).unwrap();
        let tight = tessellate_limited(&input, 0, 0, 2, 16, 200_000).unwrap();
        assert!(!coarse.positions.is_empty(), "Fallback must retain the cylinder");
        assert!(
            !tight.positions.is_empty(),
            "Tight-budget fallback must retain the cylinder"
        );
        for t in tight.positions.as_chunks::<9>().0 {
            let x = (t[0] + t[3] + t[6]) / 3.0;
            let y = (t[1] + t[4] + t[7]) / 3.0;
            assert!(
                libm::hypotf(x, y) > 0.98,
                "Tight scene budget must still preserve a round silhouette"
            );
        }

        for t in coarse.positions.as_chunks::<9>().0 {
            let x = (t[0] + t[3] + t[6]) / 3.0;
            let y = (t[1] + t[4] + t[7]) / 3.0;
            assert!(
                libm::hypotf(x, y) > 0.99,
                "Fallback must preserve the circular silhouette"
            );
        }
        assert!(
            coarse.positions.len() / 9 < 1024,
            "Roundness should not require dense axial subdivision"
        );
    }

    #[test]
    fn curved_preview_stays_close_to_the_surface_between_vertices() {
        let input = sample();
        let mesh = tessellate(&input, 0).unwrap();
        assert!(mesh.faces[1].vertex_count > 0, "The curved face must emit triangles");
        let start = mesh.faces[1].first_vertex * 3;
        for triangle in mesh.positions[start..].as_chunks::<9>().0 {
            let x = (triangle[0] + triangle[3] + triangle[6]) / 3.0 - 1.5;
            let y = (triangle[1] + triangle[4] + triangle[7]) / 3.0;
            assert!(
                libm::hypotf(x, y) > 0.997,
                "A curved face must not become a chord through its body"
            );
        }
    }

    #[test]
    fn cylinder_fits_in_the_remaining_scene_budget() {
        let cylinder: Snapshot = serde_json::from_str(include_str!("../fixtures/cylinder.json")).unwrap();
        let mut work = PREPROCESSING_WORK_LIMIT;
        let mesh = tessellate_body(&cylinder, 0, 2, MAX_SCENE_TRIANGLES, 10_000, &mut work).unwrap();
        assert!((1..=10_000).contains(&(mesh.positions.len() / 9)));
        assert_eq!(mesh.face_count, cylinder.brep.faces.len());
    }

    #[test]
    fn smoothing_budget_can_be_shared_without_discarding_curved_faces() {
        let input = sample();
        assert_eq!(
            tessellate_limited(&input, 0, 150_000, 5, 32, 1).unwrap_err(),
            TessellationError::TriangleBudgetExceeded
        );
        let coarse = tessellate_with_budget(&input, 0, 0).unwrap();
        let smooth = tessellate(&input, 0).unwrap();
        let mut remaining = PREPROCESSING_WORK_LIMIT;
        let retried = tessellate_body(
            &input,
            0,
            MAX_SCENE_TRIANGLES,
            MAX_SCENE_TRIANGLES,
            MAX_SCENE_TRIANGLES,
            &mut remaining,
        )
        .unwrap();
        assert_eq!(retried.positions, coarse.positions);
        assert_eq!(retried.face_count, coarse.faces.len());
        assert_eq!(coarse.faces.len(), smooth.faces.len());
        assert!(coarse.faces.iter().all(|face| face.vertex_count > 0));
        assert!(coarse.positions.len() < smooth.positions.len());
    }

    #[test]
    fn mapped_trim_can_exceed_the_spline_control_point_limit() {
        let mut points: Vec<_> = (0..4096).map(|i| [f64::from(i) / 4095.0, 0.0]).collect();
        points.push([1.0, 1.0]);
        let trim = Curve::Polyline { points };
        let mut remaining = PREPROCESSING_WORK_LIMIT;
        assert_eq!(
            trim.sample([0.0, 1.0], false, &mut remaining).unwrap(),
            [[0.0, 0.0], [1.0, 0.0]]
        );
    }

    #[test]
    fn trim_preprocessing_shares_a_budget_across_traces() {
        let trim = Curve::Polyline {
            points: vec![[0.0, 0.0], [0.5, 0.0], [1.0, 0.0]],
        };
        let mut remaining = 5;
        trim.sample([0.0, 1.0], false, &mut remaining).unwrap();
        assert_eq!(
            trim.sample([0.0, 1.0], false, &mut remaining).unwrap_err(),
            "Display preprocessing budget exceeded"
        );
    }

    #[test]
    fn preprocessing_budget_is_shared_between_bodies() {
        let input = sample();
        let mut measured = PREPROCESSING_WORK_LIMIT;
        tessellate_body(&input, 0, 2, MAX_SCENE_TRIANGLES, MAX_SCENE_TRIANGLES, &mut measured).unwrap();
        let mut remaining = PREPROCESSING_WORK_LIMIT - measured;

        tessellate_body(&input, 0, 2, MAX_SCENE_TRIANGLES, MAX_SCENE_TRIANGLES, &mut remaining).unwrap();
        assert_eq!(remaining, 0);
        assert_eq!(
            tessellate_body(&input, 0, 2, MAX_SCENE_TRIANGLES, MAX_SCENE_TRIANGLES, &mut remaining).unwrap_err(),
            "Display preprocessing budget exceeded".into()
        );
    }

    #[test]
    fn hole_bridging_is_charged_before_triangulation() {
        let outer = [[0., 0.], [10., 0.], [10., 10.], [0., 10.]];
        let first_hole = [[1., 1.], [2., 1.], [2., 2.], [1., 2.]];
        let second_hole = [[4., 4.], [5., 4.], [5., 5.], [4., 5.]];
        let points = [outer, first_hole, second_hole].concat();
        let mut remaining = points.len();

        assert_eq!(
            triangulate_trim(&points, vec![4, 8], &mut remaining).unwrap_err(),
            "Display preprocessing budget exceeded"
        );
    }

    #[test]
    fn trim_sampling_retains_corners_in_short_knot_spans() {
        let curve: Curve = serde_json::from_str(
            r#"{"type":"nurbs","nurbs":{
            "controlPoints":[[0,0],[1,0],[1,1],[0,1]],"order":2,
            "knotVector":[0,0,0.001,0.002,1,1]}}"#,
        )
        .unwrap();
        let mut remaining = PREPROCESSING_WORK_LIMIT;
        let points = curve.sample([0., 1.], false, &mut remaining).unwrap();
        assert!(points.iter().any(|p| (p[0] - 1.).abs() < 1e-12 && p[1].abs() < 1e-12));
        assert!(
            points
                .iter()
                .any(|p| (p[0] - 1.).abs() < 1e-12 && (p[1] - 1.).abs() < 1e-12)
        );
    }
}
