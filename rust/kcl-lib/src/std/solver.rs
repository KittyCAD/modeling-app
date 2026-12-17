use std::f64::consts::TAU;
use std::sync::Arc;

use indexmap::IndexMap;
use kcl_api::ObjectId;
use kcl_api::UnitLength;
use kcl_error::SourceRange;
use kittycad_modeling_cmds::ModelingCmd;
use kittycad_modeling_cmds::each_cmd as mcmd;
use kittycad_modeling_cmds::length_unit::LengthUnit;
use kittycad_modeling_cmds::shared::Angle as KAngle;
use kittycad_modeling_cmds::shared::PathSegment;
use kittycad_modeling_cmds::shared::Point2d as KPoint2d;
use uuid::Uuid;

use crate::ExecState;
use crate::ExecutorContext;
use crate::KclError;
use crate::errors::KclErrorDetails;
use crate::exec::NumericType;
use crate::exec::Sketch;
use crate::execution::BasePath;
use crate::execution::GeoMeta;
use crate::execution::KclVersion;
use crate::execution::Metadata;
use crate::execution::ModelingCmdMeta;
use crate::execution::Path;
use crate::execution::Segment;
use crate::execution::SegmentKind;
use crate::execution::SketchSurface;
use crate::execution::types::NumericTypeExt;
use crate::parsing::ast::types::TagNode;
use crate::std::args::TyF64;
use crate::std::sketch::StraightLineParams;
use crate::std::sketch::create_sketch;
use crate::std::sketch::relative_arc;
use crate::std::sketch::straight_line;
use crate::std::utils::distance;
use crate::std::utils::point_to_len_unit;
use crate::std::utils::point_to_mm;
use crate::std::utils::untype_point;
use crate::std::utils::untyped_point_to_mm;
use crate::std_utils::untyped_point_to_unit;

/// Unitless convergence tolerance used for KCL 2 sketch solving.
pub const SOLVER_CONVERGENCE_TOLERANCE: f64 = 1e-8;

/// KCL 3 point-point coincidence tolerance, in millimeters.
/// This measures the maximum difference between px and qx, or py and qy, aka the "max norm" or "Chebyshev distance".
pub(crate) const POINT_POINT_2D_COINCIDENT_CHEBYSHEV_TOLERANCE_MM: f64 = 1e-8;

/// KCL 3 point-point coincidence tolerance, in millimeters.
/// This measures the maximum distance on the 2D plane between P and Q, aka the "Euclidean distance".
pub(crate) const POINT_POINT_2D_COINCIDENT_EUCLIDEAN_TOLERANCE_MM: f64 =
    POINT_POINT_2D_COINCIDENT_CHEBYSHEV_TOLERANCE_MM * std::f64::consts::SQRT_2;

const CONTROL_POINT_SPLINE_SAMPLES_PER_SPAN: usize = 24;

fn build_open_uniform_knot_vector(control_count: usize, degree: usize) -> Vec<f64> {
    let span_count = control_count.saturating_sub(degree);
    let mut knots = vec![0.0; degree + 1];
    if span_count > 1 {
        for value in 1..span_count {
            knots.push(value as f64);
        }
    }
    knots.extend(std::iter::repeat_n(span_count as f64, degree + 1));
    knots
}

fn find_knot_span(parameter: f64, degree: usize, knots: &[f64], control_count: usize) -> usize {
    let n = control_count - 1;
    if parameter >= knots[n + 1] {
        return n;
    }
    if parameter <= knots[degree] {
        return degree;
    }

    let mut low = degree;
    let mut high = n + 1;
    let mut mid = (low + high) / 2;
    while parameter < knots[mid] || parameter >= knots[mid + 1] {
        if parameter < knots[mid] {
            high = mid;
        } else {
            low = mid;
        }
        mid = (low + high) / 2;
    }
    mid
}

fn de_boor_point(parameter: f64, degree: usize, knots: &[f64], controls: &[[f64; 2]]) -> [f64; 2] {
    let span = find_knot_span(parameter, degree, knots, controls.len());
    let mut points = (0..=degree).map(|j| controls[span - degree + j]).collect::<Vec<_>>();

    for r in 1..=degree {
        for j in (r..=degree).rev() {
            let knot_index = span - degree + j;
            let denominator = knots[knot_index + degree + 1 - r] - knots[knot_index];
            let alpha = if denominator.abs() <= f64::EPSILON {
                0.0
            } else {
                (parameter - knots[knot_index]) / denominator
            };
            points[j] = [
                (1.0 - alpha) * points[j - 1][0] + alpha * points[j][0],
                (1.0 - alpha) * points[j - 1][1] + alpha * points[j][1],
            ];
        }
    }

    points[degree]
}

pub(crate) fn sample_control_point_spline_points(controls: &[[f64; 2]], degree: usize) -> Vec<[f64; 2]> {
    let knots = build_open_uniform_knot_vector(controls.len(), degree);
    let span_count = controls.len().saturating_sub(degree);
    let mut samples = Vec::with_capacity(span_count * CONTROL_POINT_SPLINE_SAMPLES_PER_SPAN + 1);
    samples.push(controls[0]);

    for span_index in 0..span_count {
        let start = span_index as f64;
        let end = (span_index + 1) as f64;
        let is_last_span = span_index + 1 == span_count;
        let max_step = if is_last_span {
            CONTROL_POINT_SPLINE_SAMPLES_PER_SPAN
        } else {
            CONTROL_POINT_SPLINE_SAMPLES_PER_SPAN - 1
        };

        for step in 1..=max_step {
            let t = step as f64 / CONTROL_POINT_SPLINE_SAMPLES_PER_SPAN as f64;
            let parameter = if is_last_span && step == CONTROL_POINT_SPLINE_SAMPLES_PER_SPAN {
                end
            } else {
                start + t * (end - start)
            };
            samples.push(de_boor_point(parameter, degree, &knots, controls));
        }
    }

    samples
}

/// Create the Sketch and send to the engine. Return will be None if there are
/// no segments.
pub(crate) async fn create_segments_in_engine(
    sketch_surface: &SketchSurface,
    sketch_engine_id: Uuid,
    segments: &mut [Segment],
    segment_tags: &IndexMap<ObjectId, TagNode>,
    ctx: &ExecutorContext,
    exec_state: &mut ExecState,
    sketch_block_range: SourceRange,
) -> Result<Option<Sketch>, KclError> {
    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    enum SegmentTraversal {
        Forward,
        Reverse,
    }

    let contact_tolerance_mm = if exec_state.entry_point_version_at_least(KclVersion::V3Preview) {
        POINT_POINT_2D_COINCIDENT_EUCLIDEAN_TOLERANCE_MM
    } else {
        SOLVER_CONVERGENCE_TOLERANCE
    };

    let mut outer_sketch: Option<Sketch> = None;
    for segment in segments.iter() {
        if segment.is_construction() {
            // Don't send construction segments to the engine.
            continue;
        }

        // The start point for the segment's declared forward direction.
        let forward_start = match &segment.kind {
            SegmentKind::Point { .. } => {
                // TODO: In the engine, points currently need to be their own
                // path. Skipping them for now.
                continue;
            }
            SegmentKind::Line { start, .. } => start.clone(),
            SegmentKind::Arc { start, .. } => start.clone(),
            SegmentKind::Circle { start, .. } => start.clone(),
            SegmentKind::ControlPointSpline { controls, .. } => controls.first().cloned().ok_or_else(|| {
                KclError::new_internal(KclErrorDetails::new(
                    "Control point spline is missing control points".to_owned(),
                    vec![sketch_block_range],
                ))
            })?,
        };

        // Get the source range of the segment from its metadata, falling back to the sketch block's.
        let default_meta = Metadata {
            source_range: sketch_block_range,
        };
        let meta = segment.meta.first().unwrap_or(&default_meta);
        let range = meta.source_range;
        let mut traversal = SegmentTraversal::Forward;

        if let Some(sketch) = &mut outer_sketch {
            let forward_start_mm = point_to_mm(forward_start.clone());
            let current_pen = sketch.current_pen_position()?;
            let current_pen_mm = untyped_point_to_mm([current_pen.x, current_pen.y], current_pen.units);

            let entry_point = match &segment.kind {
                SegmentKind::Line { end, .. } | SegmentKind::Arc { end, .. } => {
                    let reverse_start_mm = point_to_mm(end.clone());
                    if distance(forward_start_mm, current_pen_mm) <= contact_tolerance_mm {
                        forward_start.clone()
                    } else if distance(reverse_start_mm, current_pen_mm) <= contact_tolerance_mm {
                        traversal = SegmentTraversal::Reverse;
                        end.clone()
                    } else {
                        forward_start.clone()
                    }
                }
                SegmentKind::Circle { .. } => forward_start.clone(),
                SegmentKind::ControlPointSpline { controls, .. } => {
                    let reverse_start = controls.last().cloned().ok_or_else(|| {
                        KclError::new_internal(KclErrorDetails::new(
                            "Control point spline is missing control points".to_owned(),
                            vec![range],
                        ))
                    })?;
                    let reverse_start_mm = point_to_mm(reverse_start.clone());
                    if distance(forward_start_mm, current_pen_mm) <= contact_tolerance_mm {
                        forward_start.clone()
                    } else if distance(reverse_start_mm, current_pen_mm) <= contact_tolerance_mm {
                        traversal = SegmentTraversal::Reverse;
                        reverse_start
                    } else {
                        forward_start.clone()
                    }
                }
                SegmentKind::Point { .. } => unreachable!("points are skipped earlier"),
            };
            let entry_point_mm = point_to_mm(entry_point.clone());

            // If the next segment already starts where the pen is, preserve continuity by
            // skipping both the engine pen move and the synthetic bookkeeping jump.
            if distance(entry_point_mm, current_pen_mm) > contact_tolerance_mm {
                let id = exec_state.next_uuid();
                if !exec_state.sketch_mode() {
                    exec_state
                        .batch_modeling_cmd(
                            ModelingCmdMeta::with_id(exec_state, ctx, range, id),
                            ModelingCmd::from(
                                mcmd::MovePathPen::builder()
                                    .path(sketch.id.into())
                                    .to(KPoint2d::from(entry_point_mm).with_z(0.0).map(LengthUnit))
                                    .build(),
                            ),
                        )
                        .await?;
                }
                // Store the current location in the sketch.
                let previous_base = sketch.paths.last().map(|p| p.get_base()).unwrap_or(&sketch.start);
                let base = BasePath {
                    from: previous_base.to,
                    to: point_to_len_unit(entry_point, sketch.units),
                    units: previous_base.units,
                    tag: None,
                    geo_meta: GeoMeta {
                        id,
                        metadata: range.into(),
                    },
                };
                sketch.paths.push_back(Path::ToPoint { base });
                sketch.synthetic_jump_path_ids.push(id);
            }
        } else {
            // Create a new path.
            let sketch = create_sketch(
                sketch_engine_id,
                sketch_surface.clone(),
                forward_start,
                None,
                !exec_state.sketch_mode(),
                exec_state,
                ctx,
                sketch_block_range,
            )
            .await?;
            outer_sketch = Some(sketch);
        };

        let Some(sketch) = &outer_sketch else {
            return Err(KclError::new_internal(KclErrorDetails::new(
                "Sketch should have been initialized before creating segments".to_owned(),
                vec![range],
            )));
        };

        // Verify that the sketch ID of the segment matches the current sketch.
        if segment.sketch_id != sketch_engine_id {
            let message = format!(
                "segment sketch ID doesn't match sketch ID being used to the engine; segment.sketch_id={:?}, sketch_engine_id={sketch_engine_id:?}",
                segment.sketch_id
            );
            debug_assert!(false, "{message}");
            return Err(KclError::new_internal(KclErrorDetails::new(message, vec![range])));
        }

        let tag = segment_tags.get(&segment.object_id).cloned();

        match &segment.kind {
            SegmentKind::Point { .. } => {
                debug_assert!(false, "Points should have been skipped earlier");
                continue;
            }
            SegmentKind::Line { end, start, .. } => {
                let to = match traversal {
                    SegmentTraversal::Forward => end.clone(),
                    SegmentTraversal::Reverse => start.clone(),
                };
                let sketch = straight_line(
                    segment.id,
                    StraightLineParams::absolute(to, sketch.clone(), tag),
                    !exec_state.sketch_mode(),
                    exec_state,
                    ctx,
                    range,
                )
                .await?;
                outer_sketch = Some(sketch);
            }
            SegmentKind::Arc {
                start,
                end,
                center,
                direction,
                ..
            } => {
                let (start, start_ty) = untype_point(start.clone());
                let Some(start_unit) = start_ty.as_length() else {
                    return Err(KclError::new_semantic(KclErrorDetails::new(
                        "Start point of arc must have length units".to_owned(),
                        vec![range],
                    )));
                };
                let (end, end_ty) = untype_point(end.clone());
                let Some(end_unit) = end_ty.as_length() else {
                    return Err(KclError::new_semantic(KclErrorDetails::new(
                        "End point of arc must have length units".to_owned(),
                        vec![range],
                    )));
                };
                let (center, center_ty) = untype_point(center.clone());
                let Some(center_unit) = center_ty.as_length() else {
                    return Err(KclError::new_semantic(KclErrorDetails::new(
                        "Center point of arc must have length units".to_owned(),
                        vec![range],
                    )));
                };
                let (traversal_start, traversal_end, traversal_start_unit, traversal_end_unit) = match traversal {
                    SegmentTraversal::Forward => (start, end, start_unit, end_unit),
                    SegmentTraversal::Reverse => (end, start, end_unit, start_unit),
                };
                let start_in_center_unit = untyped_point_to_unit(traversal_start, traversal_start_unit, center_unit);
                let end_in_center_unit = untyped_point_to_unit(traversal_end, traversal_end_unit, center_unit);
                let start_radians =
                    libm::atan2(start_in_center_unit[1] - center[1], start_in_center_unit[0] - center[0]);
                let mut end_radians = libm::atan2(end_in_center_unit[1] - center[1], end_in_center_unit[0] - center[0]);
                // Forward traversal follows the arc's declared sweep
                // direction; reverse traversal covers the same points the
                // opposite way.
                let traverses_ccw = match traversal {
                    SegmentTraversal::Forward => !direction.is_clockwise(),
                    SegmentTraversal::Reverse => direction.is_clockwise(),
                };
                if traverses_ccw {
                    if end_radians <= start_radians {
                        end_radians += std::f64::consts::TAU;
                    }
                } else if end_radians >= start_radians {
                    end_radians -= std::f64::consts::TAU;
                }
                let radius_in_center_unit = distance(center, start_in_center_unit);
                let sketch = relative_arc(
                    segment.id,
                    exec_state,
                    sketch.clone(),
                    sketch.current_pen_position()?,
                    TyF64::new(start_radians, NumericType::radians()),
                    TyF64::new(end_radians, NumericType::radians()),
                    TyF64::new(radius_in_center_unit, center_ty),
                    tag,
                    !exec_state.sketch_mode(),
                    ctx,
                    range,
                )
                .await?;
                outer_sketch = Some(sketch);
            }
            SegmentKind::Circle { start, center, .. } => {
                let (start, start_ty) = untype_point(start.clone());
                let Some(start_unit) = start_ty.as_length() else {
                    return Err(KclError::new_semantic(KclErrorDetails::new(
                        "Start point of circle must have length units".to_owned(),
                        vec![range],
                    )));
                };
                let (center, center_ty) = untype_point(center.clone());
                let Some(center_unit) = center_ty.as_length() else {
                    return Err(KclError::new_semantic(KclErrorDetails::new(
                        "Center point of circle must have length units".to_owned(),
                        vec![range],
                    )));
                };
                let start_in_center_unit = untyped_point_to_unit(start, start_unit, center_unit);
                let start_radians =
                    libm::atan2(start_in_center_unit[1] - center[1], start_in_center_unit[0] - center[0]);
                let end_radians = start_radians + TAU;
                let radius_in_center_unit = distance(center, start_in_center_unit);

                let units = center_ty.as_length().unwrap_or(UnitLength::Millimeters);
                let from = start_in_center_unit;

                let id = segment.id;

                exec_state
                    .batch_modeling_cmd(
                        ModelingCmdMeta::with_id(exec_state, ctx, range, id),
                        ModelingCmd::from(
                            mcmd::ExtendPath::builder()
                                .path(sketch.id.into())
                                .segment(PathSegment::Arc {
                                    start: KAngle::from_radians(start_radians),
                                    end: KAngle::from_radians(end_radians),
                                    center: KPoint2d::from(untyped_point_to_mm(center, units)).map(LengthUnit),
                                    radius: LengthUnit(
                                        crate::execution::types::adjust_length(
                                            units,
                                            radius_in_center_unit,
                                            UnitLength::Millimeters,
                                        )
                                        .0,
                                    ),
                                    relative: false,
                                })
                                .build(),
                        ),
                    )
                    .await?;

                let current_path = Path::Circle {
                    base: BasePath {
                        from,
                        to: from,
                        tag: tag.clone(),
                        units,
                        geo_meta: GeoMeta {
                            id,
                            metadata: range.into(),
                        },
                    },
                    radius: radius_in_center_unit,
                    center,
                    ccw: start_radians < end_radians,
                };

                let mut new_sketch = sketch.clone();
                if let Some(tag) = &tag {
                    new_sketch.add_tag(tag, &current_path, exec_state, None);
                }

                new_sketch.paths.push_back(current_path);

                outer_sketch = Some(new_sketch);
            }
            SegmentKind::ControlPointSpline { controls, degree, .. } => {
                let common_unit = controls
                    .first()
                    .and_then(|point| point[0].ty.as_length())
                    .unwrap_or(UnitLength::Millimeters);
                let mut untyped_controls = controls
                    .iter()
                    .map(|control| {
                        let (point, point_ty) = untype_point(control.clone());
                        let Some(point_unit) = point_ty.as_length() else {
                            return Err(KclError::new_semantic(KclErrorDetails::new(
                                "Control point spline points must have length units".to_owned(),
                                vec![range],
                            )));
                        };
                        Ok(untyped_point_to_unit(point, point_unit, common_unit))
                    })
                    .collect::<Result<Vec<_>, _>>()?;

                if traversal == SegmentTraversal::Reverse {
                    untyped_controls.reverse();
                }

                let sampled_points = sample_control_point_spline_points(&untyped_controls, *degree as usize);
                let mut sampled_iter = sampled_points.into_iter();
                let _ = sampled_iter.next();

                let mut next_tag = tag.clone();
                let mut sketch_acc = sketch.clone();
                for sampled_point in sampled_iter {
                    let to = [
                        TyF64::new(sampled_point[0], NumericType::length(common_unit)),
                        TyF64::new(sampled_point[1], NumericType::length(common_unit)),
                    ];
                    sketch_acc = straight_line(
                        exec_state.next_uuid(),
                        StraightLineParams::absolute(to, sketch_acc, next_tag.take()),
                        !exec_state.sketch_mode(),
                        exec_state,
                        ctx,
                        range,
                    )
                    .await?;
                }
                outer_sketch = Some(sketch_acc);
            }
        }
    }

    // Add the sketch to each segment.
    if let Some(sketch) = &outer_sketch {
        let shared_sketch = Arc::new(sketch.clone());
        for segment in segments {
            segment.sketch = Some(Arc::clone(&shared_sketch));
        }
    }

    Ok(outer_sketch)
}

#[cfg(test)]
mod tests {
    use indexmap::IndexMap;
    use kcl_api::ArcCtor;
    use kcl_api::ArcDirection;
    use kcl_api::ControlPointSplineCtor;
    use kcl_api::Expr;
    use kcl_api::LineCtor;
    use kcl_api::Number;
    use kcl_api::ObjectId;
    use kcl_api::Point2d;
    use kcl_api::UnitLength;
    use kcl_error::SourceRange;

    use super::create_segments_in_engine;
    use super::sample_control_point_spline_points;
    use crate::ExecState;
    use crate::ExecutorContext;
    use crate::KclVersion;
    use crate::execution::Path;
    use crate::execution::Plane;
    use crate::execution::Segment;
    use crate::execution::SegmentKind;
    use crate::execution::SketchSurface;
    use crate::execution::types::NumericType;
    use crate::execution::types::NumericTypeExt;
    use crate::std::args::TyF64;
    use crate::std::sketch::PlaneData;

    #[test]
    fn sample_control_point_spline_points_preserves_endpoints() {
        let controls = vec![[0.0, 0.0], [12.0, 22.0], [28.0, 22.0], [40.0, 0.0]];
        let sampled_points = sample_control_point_spline_points(&controls, 3);

        assert!(sampled_points.len() > controls.len());
        assert_eq!(sampled_points.first(), Some(&controls[0]));
        assert_eq!(sampled_points.last(), Some(&controls[controls.len() - 1]));
    }

    fn test_arc_segment(sketch_id: uuid::Uuid, surface: SketchSurface, direction: ArcDirection) -> Segment {
        let mm = |v: f64| TyF64::new(v, NumericType::length(UnitLength::Millimeters));
        let expr_point = |x: f64, y: f64| Point2d {
            x: Expr::Var(Number::from((x, UnitLength::Millimeters))),
            y: Expr::Var(Number::from((y, UnitLength::Millimeters))),
        };
        Segment {
            id: uuid::Uuid::new_v4(),
            object_id: ObjectId(100),
            kind: SegmentKind::Arc {
                start: [mm(5.0), mm(0.0)],
                end: [mm(-5.0), mm(0.0)],
                center: [mm(0.0), mm(0.0)],
                ctor: Box::new(ArcCtor {
                    start: expr_point(5.0, 0.0),
                    end: expr_point(-5.0, 0.0),
                    center: expr_point(0.0, 0.0),
                    direction: Some(direction),
                    construction: None,
                }),
                start_object_id: ObjectId(101),
                end_object_id: ObjectId(102),
                center_object_id: ObjectId(103),
                start_freedom: None,
                end_freedom: None,
                center_freedom: None,
                direction,
                construction: false,
            },
            surface,
            sketch_id,
            sketch: None,
            tag: None,
            node_path: None,
            meta: vec![],
        }
    }

    async fn lower_arc_to_path(direction: ArcDirection) -> Path {
        let ctx = ExecutorContext::new_mock(None).await;
        let mut exec_state = ExecState::new(&ctx);
        let sketch_id = exec_state.next_uuid();
        let plane = Plane::from_plane_data_skipping_engine(PlaneData::XY, &mut exec_state).unwrap();
        let sketch_surface = SketchSurface::Plane(Box::new(plane));
        let mut segments = vec![test_arc_segment(sketch_id, sketch_surface.clone(), direction)];

        let sketch = create_segments_in_engine(
            &sketch_surface,
            sketch_id,
            &mut segments,
            &IndexMap::new(),
            &ctx,
            &mut exec_state,
            SourceRange::default(),
        )
        .await
        .unwrap()
        .expect("expected sketch output");

        ctx.close().await;

        assert_eq!(sketch.paths.len(), 1, "expected exactly one path");
        sketch.paths.into_iter().next().unwrap()
    }

    /// The test arc goes from [5, 0] to [-5, 0] around [0, 0]: half a turn of
    /// radius 5 in either direction, so its length is 5 * pi, not the chord 10.
    fn assert_half_turn_of_radius_5(path: &Path) {
        let length = path.curve_length().expect("an arc has a length");
        assert!((length.n - 5.0 * std::f64::consts::PI).abs() < 1e-9, "got {}", length.n);
        assert_eq!(length.ty, NumericType::length(UnitLength::Millimeters));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn arc_lowering_sweeps_counterclockwise_by_default() {
        let path = lower_arc_to_path(ArcDirection::Ccw).await;
        assert_half_turn_of_radius_5(&path);
        let Path::Arc { base, ccw, .. } = path else {
            panic!("expected an arc path, got {path:?}");
        };
        assert!(ccw, "counterclockwise arc should sweep counterclockwise");
        assert_eq!(base.from, [5.0, 0.0]);
        assert!((base.to[0] - -5.0).abs() < 1e-9 && base.to[1].abs() < 1e-9);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn arc_lowering_sweeps_clockwise_when_direction_is_cw() {
        let path = lower_arc_to_path(ArcDirection::Cw).await;
        assert_half_turn_of_radius_5(&path);
        let Path::Arc { base, ccw, .. } = path else {
            panic!("expected an arc path, got {path:?}");
        };
        assert!(!ccw, "clockwise arc should sweep clockwise");
        assert_eq!(base.from, [5.0, 0.0]);
        assert!((base.to[0] - -5.0).abs() < 1e-9 && base.to[1].abs() < 1e-9);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn v3_segment_continuity_uses_euclidean_coincidence_tolerance() {
        for (version, code, expected_jump_count) in [
            (KclVersion::V2, "@settings(kclVersion = 2.0)\nx = 1\n", 1),
            (
                KclVersion::V3Preview,
                "@settings(kclVersion = \"3.0-preview\")\nx = 1\n",
                0,
            ),
        ] {
            let ctx = ExecutorContext::new_mock(None).await;
            let mut exec_state = ExecState::new(&ctx);
            let program = crate::Program::parse_no_errs(code).unwrap();
            exec_state.set_entry_point_kcl_version(&program).unwrap();

            let sketch_id = exec_state.next_uuid();
            let plane = Plane::from_plane_data_skipping_engine(PlaneData::XY, &mut exec_state).unwrap();
            let sketch_surface = SketchSurface::Plane(Box::new(plane));
            let mm = |value| TyF64::new(value, NumericType::length(UnitLength::Millimeters));
            let point = |x, y| Point2d {
                x: Expr::Var(Number::from((x, UnitLength::Millimeters))),
                y: Expr::Var(Number::from((y, UnitLength::Millimeters))),
            };
            let line = |start: [f64; 2], end: [f64; 2], object_id| Segment {
                id: uuid::Uuid::new_v4(),
                object_id: ObjectId(object_id),
                kind: SegmentKind::Line {
                    start: [mm(start[0]), mm(start[1])],
                    end: [mm(end[0]), mm(end[1])],
                    ctor: Box::new(LineCtor {
                        start: point(start[0], start[1]),
                        end: point(end[0], end[1]),
                        construction: None,
                    }),
                    start_object_id: ObjectId(object_id + 1),
                    end_object_id: ObjectId(object_id + 2),
                    start_freedom: None,
                    end_freedom: None,
                    construction: false,
                },
                surface: sketch_surface.clone(),
                sketch_id,
                sketch: None,
                tag: None,
                node_path: None,
                meta: vec![],
            };
            let coordinate_gap = 0.9e-8;
            let mut segments = vec![
                line([0.0, 0.0], [1.0, 0.0], 100),
                line([1.0 + coordinate_gap, coordinate_gap], [2.0, 0.0], 103),
            ];

            let sketch = create_segments_in_engine(
                &sketch_surface,
                sketch_id,
                &mut segments,
                &IndexMap::new(),
                &ctx,
                &mut exec_state,
                SourceRange::default(),
            )
            .await
            .unwrap()
            .expect("expected sketch output");

            assert_eq!(
                sketch.synthetic_jump_path_ids.len(),
                expected_jump_count,
                "version={version:?}"
            );
            ctx.close().await;
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn control_point_spline_lowering_uses_sampled_line_segments() {
        let ctx = ExecutorContext::new_mock(None).await;
        let mut exec_state = ExecState::new(&ctx);
        let sketch_id = exec_state.next_uuid();
        let plane = Plane::from_plane_data_skipping_engine(PlaneData::XY, &mut exec_state).unwrap();
        let sketch_surface = SketchSurface::Plane(Box::new(plane));
        let mut segments = vec![Segment {
            id: exec_state.next_uuid(),
            object_id: ObjectId(100),
            kind: SegmentKind::ControlPointSpline {
                controls: vec![
                    [
                        TyF64::new(0.0, NumericType::length(UnitLength::Millimeters)),
                        TyF64::new(0.0, NumericType::length(UnitLength::Millimeters)),
                    ],
                    [
                        TyF64::new(12.0, NumericType::length(UnitLength::Millimeters)),
                        TyF64::new(22.0, NumericType::length(UnitLength::Millimeters)),
                    ],
                    [
                        TyF64::new(28.0, NumericType::length(UnitLength::Millimeters)),
                        TyF64::new(22.0, NumericType::length(UnitLength::Millimeters)),
                    ],
                    [
                        TyF64::new(40.0, NumericType::length(UnitLength::Millimeters)),
                        TyF64::new(0.0, NumericType::length(UnitLength::Millimeters)),
                    ],
                ],
                ctor: Box::new(ControlPointSplineCtor {
                    points: Vec::new(),
                    construction: None,
                }),
                control_object_ids: vec![ObjectId(101), ObjectId(102), ObjectId(103), ObjectId(104)],
                control_polygon_edge_object_ids: vec![ObjectId(105), ObjectId(106), ObjectId(107)],
                control_freedoms: Vec::new(),
                degree: 3,
                construction: false,
            },
            surface: sketch_surface.clone(),
            sketch_id,
            sketch: None,
            tag: None,
            node_path: None,
            meta: vec![],
        }];

        let sketch = create_segments_in_engine(
            &sketch_surface,
            sketch_id,
            &mut segments,
            &IndexMap::new(),
            &ctx,
            &mut exec_state,
            SourceRange::default(),
        )
        .await
        .unwrap()
        .expect("expected sketch output");

        assert!(
            sketch.paths.len() > 1,
            "expected sampled line segments, not one exact path"
        );
        assert_eq!(sketch.paths.front().unwrap().get_from()[0].n, 0.0);
        assert_eq!(sketch.paths.last().unwrap().get_to()[0].n, 40.0);

        ctx.close().await;
    }
}
