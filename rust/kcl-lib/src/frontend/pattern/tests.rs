use super::*;

mod drag_tests;

const MIXED: &str = r#"
  original = line(start = [var 0mm, var 0mm], end = [var 3mm, var 0mm])
  curved = arc(start = [var 3mm, var 0mm], end = [var 5mm, var 2mm], center = [var 3mm, var 2mm])
  round = circle(start = [var 9mm, var 2mm], center = [var 8mm, var 2mm])
  marker = point(at = [var 6mm, var 5mm])
  smooth = controlPointSpline(points = [[var 1mm, var 5mm], [var 3mm, var 7mm], [var 5mm, var 5mm]])
"#;

const RIGID_CHAIN: &str = r#"
  first = line(start = [var 0mm, var 0mm], end = [var 4mm, var 0mm])
  second = line(start = [var 4mm, var 0mm], end = [var 6mm, var 2mm])
  coincident([first.end, second.start])
  horizontalDistance([first.start, first.end]) == 4mm
  verticalDistance([first.start, first.end]) == 0mm
  horizontalDistance([second.start, second.end]) == 2mm
  verticalDistance([second.start, second.end]) == 2mm
"#;

fn fail_exec<T>(error: KclErrorWithOutputs) -> T {
    panic!("{:?}", error.error)
}

fn named_id(frontend: &FrontendState, name: &str) -> ObjectId {
    frontend
        .scene_graph
        .objects
        .iter()
        .find_map(|object| {
            let ObjectKind::Segment { segment } = &object.kind else {
                return None;
            };
            let owned = match segment {
                Segment::Point(point) => point.owner.is_some(),
                Segment::Line(line) => line.owner.is_some(),
                _ => false,
            };
            (!owned && variable_name(frontend, object.id).as_deref() == Some(name)).then_some(object.id)
        })
        .unwrap_or_else(|| panic!("Missing named segment {name}"))
}

fn variable_name(frontend: &FrontendState, id: ObjectId) -> Option<String> {
    let mut program = frontend.program.ast.clone();
    let reference = frontend
        .pattern_member_reference(id, &mut program)
        .ok()
        .flatten()
        .or_else(|| source::array_member_reference(&frontend.program.ast, &frontend.scene_graph.objects[id.0].source));
    if let Some(reference) = reference {
        let mut text = String::new();
        reference.recast(&mut text, &Default::default(), 0, crate::unparser::ExprContext::Other);
        return Some(text);
    }
    let SourceRef::Simple {
        node_path: Some(path), ..
    } = &frontend.scene_graph.objects[id.0].source
    else {
        return None;
    };
    frontend.program.ast.body.iter().find_map(|item| {
        let ast::BodyItem::VariableDeclaration(declaration) = item else {
            return None;
        };
        let ast::Expr::SketchBlock(sketch) = &declaration.declaration.init else {
            return None;
        };
        sketch.body.items.iter().find_map(|item| {
            let ast::BodyItem::VariableDeclaration(declaration) = item else {
                return None;
            };
            (declaration.declaration.init.node_path() == Some(path)).then(|| declaration.name().to_owned())
        })
    })
}

async fn seeded(guide: &str, elements: &str) -> (FrontendState, ExecutorContext, ObjectId) {
    let source = format!(
        "@settings(kclVersion = 3.0, experimentalFeatures = allow)\nprofile = sketch(on = XY) {{\n  guide = {guide}\n{elements}\n}}\n"
    );
    let ctx = ExecutorContext::new_mock(None).await;
    let program = Program::parse(&source).unwrap().0.unwrap();
    let outcome = ctx
        .run_mock(&program, &MockConfig::default())
        .await
        .unwrap_or_else(fail_exec);
    let mut frontend = FrontendState::new();
    frontend.program = program;
    frontend.update_state_after_exec(outcome, true);
    let sketch = frontend
        .scene_graph
        .objects
        .iter()
        .find(|object| matches!(object.kind, ObjectKind::Sketch(_)))
        .unwrap()
        .id;
    (frontend, ctx, sketch)
}

fn group(frontend: &FrontendState) -> (ObjectId, kcl_api::SketchPattern) {
    frontend
        .scene_graph
        .objects
        .iter()
        .find_map(|object| match &object.kind {
            ObjectKind::Constraint {
                constraint: Constraint::Pattern(pattern),
            } => Some((object.id, pattern.clone())),
            _ => None,
        })
        .expect("Expected a pattern group")
}

fn anchor(frontend: &FrontendState, id: ObjectId) -> ObjectId {
    match frontend.mirror_segment(id).unwrap() {
        Segment::Point(_) => id,
        Segment::Line(line) => line.start,
        Segment::Arc(arc) => arc.start,
        Segment::Circle(circle) => circle.center,
        Segment::ControlPointSpline(spline) => spline.controls[0],
    }
}

fn assert_point(actual: [f64; 2], expected: [f64; 2]) {
    assert!(
        libm::hypot(actual[0] - expected[0], actual[1] - expected[1]) < 1e-6,
        "Expected {expected:?}, got {actual:?}"
    );
}

fn assert_drag_moved(actual: [f64; 2], before: [f64; 2]) {
    assert!(
        libm::hypot(actual[0] - before[0], actual[1] - before[1]) > 0.25,
        "Drag did not meaningfully move its point: {before:?} to {actual:?}"
    );
}

fn assert_healthy(frontend: &FrontendState) {
    for object in &frontend.scene_graph.objects {
        if let ObjectKind::Segment {
            segment: Segment::Point(point),
        } = &object.kind
        {
            assert_ne!(point.freedom, Freedom::Conflict, "Pattern created a solver conflict");
        }
    }
}

fn assert_full_span(frontend: &FrontendState) {
    let (_, pattern) = group(frontend);
    let guide = frontend.mirror_segment(pattern.guide).unwrap();
    let (start, center, sweep, closed) = match guide {
        Segment::Line(line) => (line.start, line.end, 0.0, false),
        Segment::Arc(arc) => {
            let start = frontend.mirror_point_position(arc.start).unwrap();
            let end = frontend.mirror_point_position(arc.end).unwrap();
            let center = frontend.mirror_point_position(arc.center).unwrap();
            let from = libm::atan2(start[1] - center[1], start[0] - center[0]);
            let to = libm::atan2(end[1] - center[1], end[0] - center[0]);
            let sweep = if arc.direction == ArcDirection::Ccw {
                (to - from).rem_euclid(std::f64::consts::TAU)
            } else {
                -(from - to).rem_euclid(std::f64::consts::TAU)
            };
            (arc.start, arc.center, sweep, false)
        }
        Segment::Circle(circle) => (circle.start, circle.center, std::f64::consts::TAU, true),
        _ => panic!("Unsupported guide in test"),
    };
    let start = frontend.mirror_point_position(start).unwrap();
    let center = frontend.mirror_point_position(center).unwrap();
    for row in &pattern.input {
        let divisions = if closed { row.len() } else { row.len() - 1 };
        for (index, mate) in row.iter().enumerate().skip(1) {
            let fraction = index as f64 / divisions as f64;
            let original = frontend.mirror_segment(row[0]).unwrap();
            let copy = frontend.mirror_segment(*mate).unwrap();
            assert_eq!(std::mem::discriminant(original), std::mem::discriminant(copy));
            if let (Segment::Arc(original), Segment::Arc(copy)) = (original, copy) {
                assert_eq!(original.direction, copy.direction);
            }
            if let (Segment::ControlPointSpline(original), Segment::ControlPointSpline(copy)) = (original, copy) {
                assert_eq!(original.degree, copy.degree);
            }
            let originals = mirror_point_ids(row[0], original);
            let copies = mirror_point_ids(*mate, copy);
            assert_eq!(originals.len(), copies.len());
            for (original, copy) in originals.into_iter().zip(copies) {
                let p = frontend.mirror_point_position(original).unwrap();
                let expected = if sweep == 0.0 {
                    [
                        p[0] + (center[0] - start[0]) * fraction,
                        p[1] + (center[1] - start[1]) * fraction,
                    ]
                } else {
                    let (sin, cos) = libm::sincos(sweep * fraction);
                    let x = p[0] - center[0];
                    let y = p[1] - center[1];
                    [center[0] + cos * x - sin * y, center[1] + sin * x + cos * y]
                };
                assert_point(frontend.mirror_point_position(copy).unwrap(), expected);
            }
        }
    }
    assert_healthy(frontend);
}

#[tokio::test]
async fn mixed_geometry_uses_full_line_arc_and_circle_guides() {
    for (guide, count) in [
        ("line(start = [0mm, 0mm], end = [30mm, 12mm], construction = true)", 3),
        (
            "arc(start = [12mm, 0mm], end = [0mm, 12mm], center = [0mm, 0mm], construction = true)",
            3,
        ),
        (
            "arc(start = [12mm, 0mm], end = [0mm, -12mm], center = [0mm, 0mm], direction = CW, construction = true)",
            3,
        ),
        (
            "circle(start = [12mm, 0mm], center = [0mm, 0mm], construction = true)",
            4,
        ),
    ] {
        let (mut frontend, ctx, sketch) = seeded(guide, MIXED).await;
        let mut elements = ["original", "curved", "round", "marker", "smooth"]
            .map(|name| named_id(&frontend, name))
            .to_vec();
        elements.push(anchor(&frontend, elements[0]));
        let guide = named_id(&frontend, "guide");
        let (source, _) = frontend
            .pattern_segments(&ctx, Version(0), sketch, elements, guide, count)
            .await
            .unwrap_or_else(fail_exec);
        assert_eq!(group(&frontend).1.input.len(), 5);
        assert!(group(&frontend).1.input.iter().all(|row| row.len() == count as usize));
        assert_eq!(source.text.matches("pattern(").count(), 1);
        for constructor in ["line(", "arc(", "circle(", "point(", "controlPointSpline("] {
            let expected = 1 + usize::from(guide_is_constructor(&frontend, constructor));
            assert_eq!(
                source.text.matches(&format!(" = {constructor}")).count(),
                expected,
                "Copies expanded in source: {}",
                source.text
            );
        }
        assert_full_span(&frontend);
        let program = Program::parse(&source.text).unwrap().0.unwrap();
        let outcome = ctx
            .run_mock(&program, &MockConfig::default())
            .await
            .unwrap_or_else(fail_exec);
        frontend.program = program;
        frontend.update_state_after_exec(outcome, true);
        assert_full_span(&frontend);
        let (group_id, pattern) = group(&frontend);
        let first_name = variable_name(&frontend, pattern.input[0][0]).unwrap();
        let last_name = variable_name(&frontend, *pattern.input[0].last().unwrap()).unwrap();
        let (broken, _) = frontend
            .delete_objects(&ctx, Version(0), sketch, vec![group_id], vec![])
            .await
            .unwrap_or_else(fail_exec);
        assert!(!broken.text.contains(" = pattern("));
        assert!(last_name.contains('['));
        assert_eq!(broken.text.matches("controlPointSpline(").count(), count as usize);
        let guide = frontend.mirror_segment(named_id(&frontend, "guide")).unwrap();
        let (start, end) = match guide {
            Segment::Line(line) => (line.start, Some(line.end)),
            Segment::Arc(arc) => (arc.start, Some(arc.end)),
            Segment::Circle(circle) => (circle.start, None),
            _ => unreachable!(),
        };
        assert!(!coincident_connected(
            &frontend,
            anchor(&frontend, named_id(&frontend, &first_name)),
            start,
        ));
        if let Some(end) = end {
            assert!(!coincident_connected(
                &frontend,
                anchor(&frontend, named_id(&frontend, &last_name)),
                end,
            ));
        }
        assert_healthy(&frontend);
        ctx.close().await;
    }
}

fn guide_is_constructor(frontend: &FrontendState, constructor: &str) -> bool {
    matches!(
        (frontend.mirror_segment(group(frontend).1.guide).unwrap(), constructor),
        (Segment::Line(_), "line(") | (Segment::Arc(_), "arc(") | (Segment::Circle(_), "circle(")
    )
}

#[tokio::test]
async fn circles_and_splines_keep_their_positions_when_used_as_pattern_sources() {
    for name in ["round", "smooth"] {
        let (mut frontend, ctx, sketch) = seeded(
            "line(start = [12mm, 8mm], end = [24mm, 8mm], construction = true)",
            MIXED,
        )
        .await;
        let source = named_id(&frontend, name);
        let original_points = mirror_point_ids(source, frontend.mirror_segment(source).unwrap())
            .into_iter()
            .map(|point| frontend.mirror_point_position(point).unwrap())
            .collect::<Vec<_>>();
        let guide = named_id(&frontend, "guide");
        frontend
            .pattern_segments(&ctx, Version(0), sketch, vec![source], guide, 3)
            .await
            .unwrap_or_else(fail_exec);
        assert_full_span(&frontend);
        for (point, before) in mirror_point_ids(source, frontend.mirror_segment(source).unwrap())
            .into_iter()
            .zip(original_points)
        {
            assert_point(frontend.mirror_point_position(point).unwrap(), before);
        }
        ctx.close().await;
    }
}

#[tokio::test]
async fn off_guide_creation_and_break_keep_the_original_and_guide_separate() {
    for guide in [
        "line(start = [10mm, 0mm], end = [30mm, 0mm], construction = true)",
        "arc(start = [10mm, 0mm], end = [0mm, 10mm], center = [0mm, 0mm], construction = true)",
        "circle(start = [10mm, 0mm], center = [0mm, 0mm], construction = true)",
    ] {
        let (mut frontend, ctx, sketch) = seeded(
            guide,
            "original = line(start = [var 4mm, var 3mm], end = [var 7mm, var 3mm])",
        )
        .await;
        let original = named_id(&frontend, "original");
        let guide = named_id(&frontend, "guide");
        frontend
            .pattern_segments(&ctx, Version(0), sketch, vec![original], guide, 4)
            .await
            .unwrap_or_else(fail_exec);
        assert_full_span(&frontend);
        for operation in ["count", "break", "reload"] {
            let (source, _) = if operation == "count" {
                let pattern = group(&frontend).0;
                frontend.set_pattern_count(&ctx, Version(0), sketch, pattern, 6).await
            } else if operation == "break" {
                let pattern = group(&frontend).0;
                frontend
                    .delete_objects(&ctx, Version(0), sketch, vec![pattern], vec![])
                    .await
            } else {
                frontend.execute_mock(&ctx, Version(0), sketch).await
            }
            .unwrap_or_else(fail_exec);
            let original = named_id(&frontend, "original");
            let [start, end] = endpoints(&frontend, "original");
            assert_point(frontend.mirror_point_position(start).unwrap(), [4.0, 3.0]);
            assert_point(frontend.mirror_point_position(end).unwrap(), [7.0, 3.0]);
            let guide = named_id(&frontend, "guide");
            for point in mirror_point_ids(guide, frontend.mirror_segment(guide).unwrap()) {
                assert!(!coincident_connected(&frontend, anchor(&frontend, original), point));
            }
            if operation == "count" {
                assert_full_span(&frontend);
            } else {
                assert!(!source.text.contains(" = pattern("));
            }
            assert_healthy(&frontend);
        }
        ctx.close().await;
    }
}

#[tokio::test]
async fn guide_dimensions_added_before_or_after_pattern_remain_live() {
    for (guide, constraints) in [
        (
            "line(start = [var 0mm, var 0mm], end = [var 12mm, var 0mm], construction = true)",
            "coincident([guide.start, ORIGIN])\n  horizontal(guide)",
        ),
        (
            "arc(start = [var 12mm, 0mm], end = [0mm, var 12mm], center = [0mm, 0mm], construction = true)",
            "",
        ),
        (
            "circle(start = [var 12mm, 0mm], center = [0mm, 0mm], construction = true)",
            "",
        ),
    ] {
        let elements =
            format!("{constraints}\n  original = line(start = [var 12mm, var 0mm], end = [var 14mm, var 1mm])");
        for dimension_first in [true, false] {
            let (mut frontend, ctx, sketch) = seeded(guide, &elements).await;
            for create_dimension in [dimension_first, !dimension_first] {
                let guide = named_id(&frontend, "guide");
                if create_dimension {
                    let number = Number {
                        value: 24.0,
                        units: NumericSuffix::Mm,
                    };
                    let source = kcl_api::ConstraintSource {
                        expr: "24mm".to_owned(),
                        is_literal: true,
                    };
                    let constraint = if let Segment::Line(line) = frontend.mirror_segment(guide).unwrap() {
                        Constraint::Distance(Distance {
                            segments: vec![line.start.into(), line.end.into()],
                            distance: number,
                            label_position: None,
                            source,
                        })
                    } else {
                        Constraint::Radius(Radius {
                            arc: guide,
                            radius: number,
                            label_position: None,
                            source,
                        })
                    };
                    frontend
                        .add_constraint(&ctx, Version(0), sketch, constraint)
                        .await
                        .unwrap_or_else(fail_exec);
                } else {
                    let original = named_id(&frontend, "original");
                    frontend
                        .pattern_segments(&ctx, Version(0), sketch, vec![original], guide, 4)
                        .await
                        .unwrap_or_else(fail_exec);
                }
            }
            assert_full_span(&frontend);
            let source_points = endpoints(&frontend, "original");
            assert_point(frontend.mirror_point_position(source_points[0]).unwrap(), [12.0, 0.0]);
            assert_point(frontend.mirror_point_position(source_points[1]).unwrap(), [14.0, 1.0]);
            let before = frontend
                .mirror_point_position(anchor(&frontend, group(&frontend).1.input[0][1]))
                .unwrap();
            let dimension = frontend
                .scene_graph
                .objects
                .iter()
                .find(|object| {
                    matches!(
                        object.kind,
                        ObjectKind::Constraint {
                            constraint: Constraint::Distance(_) | Constraint::Radius(_)
                        }
                    )
                })
                .unwrap()
                .id;
            frontend
                .edit_constraint_value(&ctx, Version(0), sketch, dimension, "36mm".to_owned())
                .await
                .unwrap_or_else(fail_exec);
            assert_full_span(&frontend);
            let source_points = endpoints(&frontend, "original");
            assert_point(frontend.mirror_point_position(source_points[0]).unwrap(), [12.0, 0.0]);
            assert_point(frontend.mirror_point_position(source_points[1]).unwrap(), [14.0, 1.0]);
            let after = frontend
                .mirror_point_position(anchor(&frontend, group(&frontend).1.input[0][1]))
                .unwrap();
            match frontend.mirror_segment(named_id(&frontend, "guide")).unwrap() {
                Segment::Line(_) => assert!(
                    libm::hypot(after[0] - before[0], after[1] - before[1]) > 1.0,
                    "Guide length did not move its pattern"
                ),
                Segment::Arc(arc) => {
                    let start = frontend.mirror_point_position(arc.start).unwrap();
                    let center = frontend.mirror_point_position(arc.center).unwrap();
                    assert!((libm::hypot(start[0] - center[0], start[1] - center[1]) - 36.0).abs() < 1e-6);
                    assert_point(after, before);
                }
                Segment::Circle(circle) => {
                    let start = frontend.mirror_point_position(circle.start).unwrap();
                    let center = frontend.mirror_point_position(circle.center).unwrap();
                    assert!((libm::hypot(start[0] - center[0], start[1] - center[1]) - 36.0).abs() < 1e-6);
                    assert_point(after, before);
                }
                _ => panic!("Expected a pattern guide"),
            }
            ctx.close().await;
        }
    }
}

#[tokio::test]
async fn arc_pattern_reseeds_major_span_and_reverse_seam_after_ordinary_pins() {
    let (sin, cos) = libm::sincos(std::f64::consts::PI / 18.0);
    for (name, clockwise, initial_end, target_end) in [
        ("ccw-quarter-to-major", false, [0.0, 10.0], [3.0, -27.0]),
        (
            "ccw-350-to-10",
            false,
            [10.0 * cos, -10.0 * sin],
            [3.0 + 25.0 * cos, -2.0 + 25.0 * sin],
        ),
        (
            "cw-350-to-10",
            true,
            [10.0 * cos, 10.0 * sin],
            [3.0 + 25.0 * cos, -2.0 - 25.0 * sin],
        ),
    ] {
        eprintln!("Arc pattern stress case: {name}");
        let direction = if clockwise { "direction = CW, " } else { "" };
        let guide = format!(
            "arc(start = [var 10mm, var 0mm], end = [var {:.17}mm, var {:.17}mm], center = [var 0mm, var 0mm], {direction}construction = true)",
            initial_end[0], initial_end[1],
        );
        let (mut frontend, ctx, sketch) = seeded(
            &guide,
            r#"
  original = line(start = [var 10mm, var 0mm], end = [var 12mm, var 1mm])
  sourceStart = point(at = [10mm, 0mm])
  coincident([original.start, sourceStart])
  horizontalDistance([original.start, original.end]) == 2mm
  verticalDistance([original.start, original.end]) == 1mm
"#,
        )
        .await;
        let original = named_id(&frontend, "original");
        let guide = named_id(&frontend, "guide");
        let (source, _) = frontend
            .pattern_segments(&ctx, Version(0), sketch, vec![original], guide, 6)
            .await
            .unwrap_or_else(|error| panic!("{name}: initial pattern failed: {:?}", error.error));
        assert_full_span(&frontend);

        // Keep the old var guesses. Only ordinary point pins change the guide's equations.
        let close = source.text.rfind('}').expect("Expected sketch closing brace");
        let pins = format!(
            r#"
  targetCenter = point(at = [3mm, -2mm])
  targetStart = point(at = [28mm, -2mm])
  targetEnd = point(at = [{:.17}mm, {:.17}mm])
  coincident([guide.center, targetCenter])
  coincident([guide.start, targetStart])
  coincident([guide.end, targetEnd])
"#,
            target_end[0], target_end[1]
        );
        let pinned_source = format!("{}{}{}", &source.text[..close], pins, &source.text[close..]);
        let program = Program::parse(&pinned_source).unwrap().0.unwrap();
        let outcome = ctx
            .run_mock(&program, &MockConfig::default())
            .await
            .unwrap_or_else(|error| panic!("{name}: pinned pattern failed: {:?}", error.error));
        frontend.program = program;
        frontend.update_state_after_exec(outcome, true);
        assert_eq!(group(&frontend).1.input[0].len(), 6);
        assert_full_span(&frontend);
        let Segment::Arc(guide) = frontend.mirror_segment(named_id(&frontend, "guide")).unwrap() else {
            panic!("Expected settled guide arc")
        };
        assert_point(frontend.mirror_point_position(guide.center).unwrap(), [3.0, -2.0]);
        assert_point(frontend.mirror_point_position(guide.start).unwrap(), [28.0, -2.0]);
        assert_point(frontend.mirror_point_position(guide.end).unwrap(), target_end);
        let Segment::Line(original) = frontend.mirror_segment(named_id(&frontend, "original")).unwrap() else {
            panic!("Expected original line")
        };
        assert_point(frontend.mirror_point_position(original.start).unwrap(), [10.0, 0.0]);
        assert_point(frontend.mirror_point_position(original.end).unwrap(), [12.0, 1.0]);
        ctx.close().await;
    }
}

#[tokio::test]
async fn invalid_pattern_creation_is_atomic_and_fixed_off_guide_sources_are_allowed() {
    let (mut frontend, ctx, sketch) = seeded(
        "line(start = [0mm, 0mm], end = [12mm, 0mm], construction = true)",
        "original = line(start = [5mm, 5mm], end = [6mm, 5mm])",
    )
    .await;
    let source = frontend.program.original_file_contents.clone();
    let graph = serde_json::to_value(&frontend.scene_graph).unwrap();
    let solid_references = frontend.solid_references.clone();
    let point_freedom_cache = frontend.point_freedom_cache.clone();
    let original = named_id(&frontend, "original");
    let guide = named_id(&frontend, "guide");
    let endpoint = anchor(&frontend, guide);
    for (elements, count) in [
        (vec![original], 1),
        (vec![original], 101),
        (vec![guide], 3),
        (vec![endpoint], 3),
        (vec![], 3),
    ] {
        assert!(
            frontend
                .pattern_segments(&ctx, Version(0), sketch, elements, guide, count)
                .await
                .is_err()
        );
        assert_eq!(frontend.program.original_file_contents, source);
        assert_eq!(serde_json::to_value(&frontend.scene_graph).unwrap(), graph);
        assert_eq!(frontend.solid_references.len(), solid_references.len());
        for (id, before) in &solid_references {
            let after = frontend
                .solid_references
                .get(id)
                .expect("Missing solid reference after rollback");
            assert_eq!(after.variable_name, before.variable_name);
            assert_eq!(after.output_index, before.output_index);
        }
        assert_eq!(frontend.point_freedom_cache, point_freedom_cache);
    }
    frontend
        .pattern_segments(&ctx, Version(0), sketch, vec![original], guide, 3)
        .await
        .unwrap_or_else(fail_exec);
    assert_full_span(&frontend);
    let [start, end] = endpoints(&frontend, "original");
    assert_point(frontend.mirror_point_position(start).unwrap(), [5.0, 5.0]);
    assert_point(frontend.mirror_point_position(end).unwrap(), [6.0, 5.0]);
    ctx.close().await;
}

#[tokio::test]
async fn checkpoints_restore_compact_creation_count_and_materialized_break() {
    let (mut frontend, ctx, sketch) = seeded(
        "line(start = [0mm, 0mm], end = [18mm, 0mm], construction = true)",
        MIXED,
    )
    .await;
    let (_, scene) = frontend
        .execute_mock(&ctx, Version(0), sketch)
        .await
        .unwrap_or_else(fail_exec);
    let before = frontend
        .create_sketch_checkpoint(&ctx.cache, scene.exec_outcome)
        .await
        .unwrap();
    let original = named_id(&frontend, "original");
    let guide = named_id(&frontend, "guide");
    let (_, scene) = frontend
        .pattern_segments(&ctx, Version(0), sketch, vec![original], guide, 3)
        .await
        .unwrap_or_else(fail_exec);
    let after = frontend
        .create_sketch_checkpoint(&ctx.cache, scene.exec_outcome)
        .await
        .unwrap();
    let (pattern_id, _) = group(&frontend);
    let (_, scene) = frontend
        .set_pattern_count(&ctx, Version(0), sketch, pattern_id, 5)
        .await
        .unwrap_or_else(fail_exec);
    let resized = frontend
        .create_sketch_checkpoint(&ctx.cache, scene.exec_outcome)
        .await
        .unwrap();
    let copy = variable_name(&frontend, group(&frontend).1.input[0][4]).unwrap();
    let (pattern_id, _) = group(&frontend);
    let (_, scene) = frontend
        .delete_objects(&ctx, Version(0), sketch, vec![pattern_id], vec![])
        .await
        .unwrap_or_else(fail_exec);
    let broken = frontend
        .create_sketch_checkpoint(&ctx.cache, scene.exec_outcome)
        .await
        .unwrap();
    frontend.restore_sketch_checkpoint(&ctx.cache, before).await.unwrap();
    assert!(!frontend.scene_graph.objects.iter().any(|object| matches!(
        object.kind,
        ObjectKind::Constraint {
            constraint: Constraint::Pattern(_)
        }
    )));
    frontend.restore_sketch_checkpoint(&ctx.cache, after).await.unwrap();
    assert_eq!(group(&frontend).1.input[0].len(), 3);
    assert_full_span(&frontend);
    frontend.restore_sketch_checkpoint(&ctx.cache, resized).await.unwrap();
    assert_eq!(group(&frontend).1.input[0].len(), 5);
    assert_full_span(&frontend);
    frontend.restore_sketch_checkpoint(&ctx.cache, broken).await.unwrap();
    assert!(frontend.scene_graph.objects.iter().all(|object| !matches!(
        object.kind,
        ObjectKind::Constraint {
            constraint: Constraint::Pattern(_)
        }
    )));
    assert!(matches!(
        frontend.mirror_segment(named_id(&frontend, &copy)).unwrap(),
        Segment::Line(_)
    ));
    let program = Program::parse(&frontend.program.original_file_contents)
        .unwrap()
        .0
        .unwrap();
    let outcome = ctx
        .run_mock(&program, &MockConfig::default())
        .await
        .unwrap_or_else(fail_exec);
    frontend.program = program;
    frontend.update_state_after_exec(outcome, true);
    assert!(matches!(
        frontend.mirror_segment(named_id(&frontend, &copy)).unwrap(),
        Segment::Line(_)
    ));
    assert_healthy(&frontend);
    ctx.close().await;
}

#[tokio::test]
async fn count_changes_keep_retained_index_references_and_full_span() {
    let (mut frontend, ctx, sketch) = seeded(
        "line(start = [0mm, 0mm], end = [30mm, 0mm], construction = true)",
        r#"
  original = line(start = [var 0mm, var 0mm], end = [var 2mm, var 1mm])
  horizontalDistance([original.start, original.end]) == 2mm
  verticalDistance([original.start, original.end]) == 1mm
"#,
    )
    .await;
    let original = named_id(&frontend, "original");
    let guide = named_id(&frontend, "guide");
    frontend
        .pattern_segments(&ctx, Version(0), sketch, vec![original], guide, 3)
        .await
        .unwrap_or_else(fail_exec);
    let retained = variable_name(&frontend, group(&frontend).1.input[0][1]).unwrap();
    let copy = endpoints(&frontend, &retained);
    frontend
        .add_constraint(
            &ctx,
            Version(0),
            sketch,
            Constraint::HorizontalDistance(Distance {
                segments: copy.into_iter().map(Into::into).collect(),
                distance: Number {
                    value: 2.0,
                    units: NumericSuffix::Mm,
                },
                label_position: None,
                source: kcl_api::ConstraintSource {
                    expr: "2mm".to_owned(),
                    is_literal: true,
                },
            }),
        )
        .await
        .unwrap_or_else(fail_exec);
    for count in [5, 2] {
        let (id, _) = group(&frontend);
        let (source, scene) = frontend
            .set_pattern_count(&ctx, Version(0), sketch, id, count)
            .await
            .unwrap_or_else(fail_exec);
        let (new_id, pattern) = group(&frontend);
        assert_eq!(pattern.input[0].len(), count as usize);
        assert_eq!(scene.new_objects, vec![new_id]);
        assert!(scene.invalidates_ids);
        assert_eq!(variable_name(&frontend, pattern.input[0][1]).unwrap(), retained);
        assert!(source.text.contains(&format!("count = {count}")));
        assert!(source.text.contains(&format!("{retained}.start")));
        assert_full_span(&frontend);
    }
    let end = endpoints(&frontend, &retained);
    assert_point(frontend.mirror_point_position(end[0]).unwrap(), [30.0, 0.0]);
    assert_point(frontend.mirror_point_position(end[1]).unwrap(), [32.0, 1.0]);
    ctx.close().await;
}

#[tokio::test]
async fn count_reduction_blocks_referenced_tail_instances_without_changing_the_sketch() {
    for usage in [
        "horizontalDistance([instances[3][0].start, instances[3][0].end]) == 2mm",
        "retained = instances[3][0]",
    ] {
        let elements = format!(
            r#"
  original = line(start = [var 0mm, var 0mm], end = [var 2mm, var 1mm])
  horizontalDistance([original.start, original.end]) == 2mm
  verticalDistance([original.start, original.end]) == 1mm
  instances = pattern([original], guide = guide, count = 4)
  {usage}
"#
        );
        let (mut frontend, ctx, sketch) = seeded(
            "line(start = [0mm, 0mm], end = [30mm, 0mm], construction = true)",
            &elements,
        )
        .await;
        assert_full_span(&frontend);
        let source = frontend.program.original_file_contents.clone();
        let graph = serde_json::to_value(&frontend.scene_graph).unwrap();
        let freedom = frontend.point_freedom_cache.clone();
        let (id, _) = group(&frontend);
        assert!(
            frontend
                .set_pattern_count(&ctx, Version(0), sketch, id, 3)
                .await
                .is_err(),
            "Removed a referenced tail: {usage}"
        );
        assert_eq!(frontend.program.original_file_contents, source);
        assert_eq!(serde_json::to_value(&frontend.scene_graph).unwrap(), graph);
        assert_eq!(frontend.point_freedom_cache, freedom);
        assert_full_span(&frontend);
        ctx.close().await;
    }
}

fn variable_point(position: [f64; 2]) -> Point2d<Expr> {
    let number = |value| {
        Expr::Var(Number {
            value,
            units: NumericSuffix::Mm,
        })
    };
    Point2d {
        x: number(position[0]),
        y: number(position[1]),
    }
}

#[tokio::test]
async fn count_decrease_validates_downstream_aliases_without_changing_the_live_cache_on_failure() {
    for (downstream, succeeds) in [
        ("allCopies = profile.instances\npicked = allCopies[3][0]\n", false),
        ("allCopies = profile.instances\npicked = allCopies[1][0]\n", true),
        (
            "solid = extrude(region(point = [0mm, 0mm], sketch = profile), length = 2mm)\n",
            true,
        ),
    ] {
        let (mut frontend, ctx, sketch) = seeded(
            "line(start = [0mm, 0mm], end = [30mm, 0mm], construction = true)",
            r#"
  original = circle(start = [var 1mm, var 0mm], center = [var 0mm, var 0mm])
  radius(original) == 1mm
  instances = pattern([original], guide = guide, count = 4)
"#,
        )
        .await;
        let program = Program::parse(&format!("{}{downstream}", frontend.program.original_file_contents))
            .unwrap()
            .0
            .unwrap();
        let outcome = ctx
            .run_mock(
                &program,
                &MockConfig {
                    use_prev_memory: false,
                    ..Default::default()
                },
            )
            .await
            .unwrap_or_else(fail_exec);
        assert!(outcome.issues.iter().all(|issue| !issue.severity.is_err()));
        frontend.program = program;
        frontend.update_state_after_exec(outcome, true);
        let source = frontend.program.original_file_contents.clone();
        let graph = serde_json::to_value(&frontend.scene_graph).unwrap();
        let freedom = frontend.point_freedom_cache.clone();
        let memory = ctx.cache.read_old_memory().await.unwrap().scene_objects;
        let (id, _) = group(&frontend);
        let result = frontend.set_pattern_count(&ctx, Version(0), sketch, id, 3).await;
        if succeeds {
            let (source, _) = result.unwrap_or_else(fail_exec);
            assert_eq!(group(&frontend).1.input[0].len(), 3);
            assert!(source.text.contains(if downstream.starts_with("allCopies") {
                "picked = allCopies[1][0]"
            } else {
                "solid = extrude("
            }));
            assert_full_span(&frontend);
            let candidate = Program::parse(&source.text).unwrap().0.unwrap();
            let validation = ctx.clone().with_cache(crate::execution::Cache::default());
            let outcome = validation
                .run_mock(
                    &candidate,
                    &MockConfig {
                        use_prev_memory: false,
                        ..Default::default()
                    },
                )
                .await
                .unwrap_or_else(fail_exec);
            assert!(outcome.issues.iter().all(|issue| !issue.severity.is_err()));
        } else {
            assert!(result.is_err(), "Removed an aliased tail used after the sketch");
            assert_eq!(frontend.program.original_file_contents, source);
            assert_eq!(serde_json::to_value(&frontend.scene_graph).unwrap(), graph);
            assert_eq!(frontend.point_freedom_cache, freedom);
            assert_eq!(ctx.cache.read_old_memory().await.unwrap().scene_objects, memory);
            assert_full_span(&frontend);
        }
        ctx.close().await;
    }
}

fn graph_point(graph: &SceneGraph, id: ObjectId) -> [f64; 2] {
    let ObjectKind::Segment {
        segment: Segment::Point(point),
    } = &graph.objects[id.0].kind
    else {
        panic!("Expected point {id:?}");
    };
    [point.position.x.value, point.position.y.value]
}

#[tokio::test]
async fn two_group_drag_previews_and_commit_keep_compact_patterns_and_baseline_ids() {
    let (mut frontend, ctx, sketch) = seeded(
        "line(start = [0mm, 0mm], end = [0mm, 20mm], construction = true)",
        r#"
  guide2 = line(start = [30mm, 0mm], end = [30mm, 20mm], construction = true)
  first = line(start = [var 0mm, var 0mm], end = [var 4mm, var 0mm])
  second = line(start = [var 30mm, var 0mm], end = [var 34mm, var 0mm])
  horizontalDistance([first.start, first.end]) == 4mm
  verticalDistance([first.start, first.end]) == 0mm
  horizontalDistance([second.start, second.end]) == 4mm
  verticalDistance([second.start, second.end]) == 0mm
"#,
    )
    .await;
    let first = named_id(&frontend, "first");
    let guide = named_id(&frontend, "guide");
    frontend
        .pattern_segments(&ctx, Version(0), sketch, vec![first], guide, 3)
        .await
        .unwrap_or_else(fail_exec);
    let first_copy = group(&frontend).1.input[0][1];
    let second = named_id(&frontend, "second");
    let guide2 = named_id(&frontend, "guide2");
    frontend
        .pattern_segments(&ctx, Version(0), sketch, vec![second], guide2, 3)
        .await
        .unwrap_or_else(fail_exec);
    let second_copy = frontend
        .scene_graph
        .objects
        .iter()
        .rev()
        .find_map(|object| match &object.kind {
            ObjectKind::Constraint {
                constraint: Constraint::Pattern(pattern),
            } => Some(pattern.input[0][1]),
            _ => None,
        })
        .unwrap();
    let copies = [first_copy, second_copy];
    let names = copies.map(|id| variable_name(&frontend, id).unwrap());
    let points = endpoints(&frontend, &names[1]);
    frontend
        .add_constraint(
            &ctx,
            Version(0),
            sketch,
            Constraint::Distance(Distance {
                segments: points.into_iter().map(Into::into).collect(),
                distance: Number {
                    value: 4.0,
                    units: NumericSuffix::Mm,
                },
                label_position: Some(Point2d {
                    x: Number {
                        value: 34.0,
                        units: NumericSuffix::Mm,
                    },
                    y: Number {
                        value: 12.0,
                        units: NumericSuffix::Mm,
                    },
                }),
                source: kcl_api::ConstraintSource {
                    expr: "4mm".to_owned(),
                    is_literal: true,
                },
            }),
        )
        .await
        .unwrap_or_else(fail_exec);
    let dimension = frontend
        .scene_graph
        .objects
        .iter()
        .find(|object| {
            matches!(
                object.kind,
                ObjectKind::Constraint {
                    constraint: Constraint::Distance(_)
                }
            )
        })
        .unwrap()
        .clone();
    let baseline = frontend.scene_graph.clone();
    let baseline_source = frontend.program.original_file_contents.clone();
    let baseline_json = serde_json::to_value(&baseline).unwrap();
    let mut displayed = baseline.clone();
    let mut last_edits = Vec::new();
    let mut last_target = None;
    for step in 1..=2 {
        let edits = copies
            .iter()
            .map(|id| {
                let ObjectKind::Segment {
                    segment: Segment::Line(line),
                } = &displayed.objects[id.0].kind
                else {
                    panic!("Preview changed the identity of {id:?}");
                };
                let translated = |point| {
                    let point = graph_point(&displayed, point);
                    variable_point([point[0] + 1.0, point[1] + 1.0])
                };
                ExistingSegmentCtor {
                    id: *id,
                    ctor: SegmentCtor::Line(LineCtor {
                        start: translated(line.start),
                        end: translated(line.end),
                        construction: Some(false),
                    }),
                }
            })
            .collect::<Vec<_>>();
        let target = Point2d {
            x: Number {
                value: 32.0 + f64::from(step),
                units: NumericSuffix::Mm,
            },
            y: Number {
                value: 10.0 + f64::from(step),
                units: NumericSuffix::Mm,
            },
        };
        let (source, scene) = frontend
            .edit_segments_with_options(
                &ctx,
                Version(0),
                sketch,
                edits.clone(),
                EditSegmentsOptions {
                    anchor_segment_ids: Some(vec![copies[0]]),
                    drag_anchors: vec![SegmentDragAnchor {
                        segment_id: copies[1],
                        target: target.clone(),
                    }],
                    constraint_label_edits: Vec::new(),
                    commit_solved_initial_guesses: false,
                },
            )
            .await
            .unwrap_or_else(fail_exec);
        assert_eq!(frontend.program.original_file_contents, baseline_source);
        assert_eq!(serde_json::to_value(&frontend.scene_graph).unwrap(), baseline_json);
        assert_eq!(source.text, baseline_source);
        assert!(!scene.invalidates_ids);
        assert!(scene.exec_outcome.issues.iter().all(|issue| !issue.severity.is_err()));
        for id in copies {
            let old = &baseline.objects[id.0];
            let preview = &scene.new_graph.objects[id.0];
            assert_eq!(preview.id, id);
            assert_eq!(preview.source, old.source);
            let (
                ObjectKind::Segment {
                    segment: Segment::Line(old),
                },
                ObjectKind::Segment {
                    segment: Segment::Line(preview),
                },
            ) = (&old.kind, &preview.kind)
            else {
                panic!("Preview changed a dragged line's type");
            };
            assert_eq!([preview.start, preview.end], [old.start, old.end]);
            for point in [preview.start, preview.end] {
                let before = graph_point(&baseline, point);
                assert_point(
                    graph_point(&scene.new_graph, point),
                    [before[0] + f64::from(step), before[1] + f64::from(step)],
                );
                let ObjectKind::Segment {
                    segment: Segment::Point(point),
                } = &scene.new_graph.objects[point.0].kind
                else {
                    panic!("Expected preview point")
                };
                assert_eq!(point.owner, Some(id));
                assert!(point.constraints.iter().all(|constraint| matches!(
                    scene.new_graph.objects[constraint.0].kind,
                    ObjectKind::Constraint { .. }
                )));
            }
        }
        for object in &baseline.objects {
            if matches!(
                object.kind,
                ObjectKind::Constraint {
                    constraint: Constraint::Pattern(_)
                }
            ) {
                assert!(matches!(
                    scene.new_graph.objects[object.id.0].kind,
                    ObjectKind::Constraint {
                        constraint: Constraint::Pattern(_)
                    }
                ));
            }
        }
        displayed = scene.new_graph;
        last_edits = edits;
        last_target = Some(target);
    }
    let label = Point2d {
        x: Number {
            value: 36.0,
            units: NumericSuffix::Mm,
        },
        y: Number {
            value: 14.0,
            units: NumericSuffix::Mm,
        },
    };
    let (source, scene) = frontend
        .edit_segments_with_options(
            &ctx,
            Version(0),
            sketch,
            last_edits,
            EditSegmentsOptions {
                anchor_segment_ids: Some(vec![copies[0]]),
                drag_anchors: vec![SegmentDragAnchor {
                    segment_id: copies[1],
                    target: last_target.unwrap(),
                }],
                constraint_label_edits: vec![ConstraintLabelPositionEdit {
                    constraint_id: dimension.id,
                    label_position: label.clone(),
                }],
                commit_solved_initial_guesses: true,
            },
        )
        .await
        .unwrap_or_else(fail_exec);
    assert!(!scene.invalidates_ids);
    assert_eq!(source.text.matches(" = pattern(").count(), 2);
    for (index, name) in names.iter().enumerate() {
        let points = endpoints(&frontend, name);
        let ObjectKind::Segment {
            segment: Segment::Line(line),
        } = &baseline.objects[copies[index].0].kind
        else {
            panic!("Expected baseline line")
        };
        let before = graph_point(&baseline, line.start);
        assert_point(
            frontend.mirror_point_position(points[0]).unwrap(),
            [before[0] + 2.0, before[1] + 2.0],
        );
    }
    let ObjectKind::Constraint {
        constraint: Constraint::Distance(distance),
    } = &frontend
        .scene_graph
        .objects
        .iter()
        .find(|object| {
            matches!(
                object.kind,
                ObjectKind::Constraint {
                    constraint: Constraint::Distance(_)
                }
            ) && generator::same_source(&dimension.source, &object.source)
        })
        .unwrap()
        .kind
    else {
        panic!("Expected retained distance")
    };
    assert_eq!(distance.label_position, Some(label));
    assert_healthy(&frontend);
    ctx.close().await;
}

#[tokio::test]
async fn construction_override_changes_only_the_selected_source_or_copy() {
    for selected in [0, 1] {
        let (mut frontend, ctx, sketch) = seeded(
            "line(start = [0mm, 0mm], end = [0mm, 30mm], construction = true)",
            "original = line(start = [var 0mm, var 0mm], end = [var 4mm, var 1mm])",
        )
        .await;
        let original = named_id(&frontend, "original");
        let guide = named_id(&frontend, "guide");
        frontend
            .pattern_segments(&ctx, Version(0), sketch, vec![original], guide, 3)
            .await
            .unwrap_or_else(fail_exec);
        let (_, pattern) = group(&frontend);
        let names = pattern.input[0]
            .iter()
            .map(|id| variable_name(&frontend, *id).unwrap())
            .collect::<Vec<_>>();
        let id = pattern.input[0][selected];
        let points = endpoints(&frontend, &names[selected]).map(|point| frontend.mirror_point_position(point).unwrap());
        let (source, _) = frontend
            .edit_segments(
                &ctx,
                Version(0),
                sketch,
                vec![ExistingSegmentCtor {
                    id,
                    ctor: SegmentCtor::Line(LineCtor {
                        start: variable_point(points[0]),
                        end: variable_point(points[1]),
                        construction: Some(true),
                    }),
                }],
            )
            .await
            .unwrap_or_else(fail_exec);
        assert!(!source.text.contains(" = pattern("));
        for (index, name) in names.iter().enumerate() {
            let Segment::Line(line) = frontend.mirror_segment(named_id(&frontend, name)).unwrap() else {
                panic!("Expected line")
            };
            assert_eq!(line.construction, index == selected, "Construction changed on {name}");
        }
        assert_eq!(
            frontend
                .scene_graph
                .objects
                .iter()
                .filter(|object| matches!(
                    object.kind,
                    ObjectKind::Constraint {
                        constraint: Constraint::PatternMate(_)
                    }
                ))
                .count(),
            2
        );
        assert_healthy(&frontend);
        ctx.close().await;
    }
}

#[tokio::test]
async fn guide_construction_toggle_keeps_the_compact_pattern_and_all_copy_positions() {
    let (mut frontend, ctx, sketch) = seeded(
        "line(start = [0mm, 0mm], end = [0mm, 30mm], construction = true)",
        "original = line(start = [var 0mm, var 0mm], end = [var 4mm, var 1mm])",
    )
    .await;
    let original = named_id(&frontend, "original");
    let guide = named_id(&frontend, "guide");
    frontend
        .pattern_segments(&ctx, Version(0), sketch, vec![original], guide, 3)
        .await
        .unwrap_or_else(fail_exec);
    let (_, pattern) = group(&frontend);
    let before = pattern.input[0]
        .iter()
        .map(|id| {
            mirror_point_ids(*id, frontend.mirror_segment(*id).unwrap())
                .into_iter()
                .map(|point| frontend.mirror_point_position(point).unwrap())
                .collect::<Vec<_>>()
        })
        .collect::<Vec<_>>();
    let Segment::Line(line) = frontend.mirror_segment(guide).unwrap() else {
        panic!("Expected guide line")
    };
    let SegmentCtor::Line(mut ctor) = line.ctor.clone() else {
        panic!("Expected guide constructor")
    };
    ctor.construction = Some(false);
    let (source, _) = frontend
        .edit_segments_with_options(
            &ctx,
            Version(0),
            sketch,
            vec![ExistingSegmentCtor {
                id: guide,
                ctor: SegmentCtor::Line(ctor),
            }],
            EditSegmentsOptions {
                anchor_segment_ids: Some(Vec::new()),
                drag_anchors: Vec::new(),
                constraint_label_edits: Vec::new(),
                commit_solved_initial_guesses: true,
            },
        )
        .await
        .unwrap_or_else(fail_exec);
    let (_, pattern) = group(&frontend);
    assert_eq!(pattern.input[0].len(), 3);
    assert_eq!(source.text.matches(" = pattern(").count(), 1);
    for (index, id) in pattern.input[0].iter().enumerate() {
        let Segment::Line(line) = frontend.mirror_segment(*id).unwrap() else {
            panic!("Expected patterned line")
        };
        assert!(!line.construction);
        for (point, expected) in mirror_point_ids(*id, frontend.mirror_segment(*id).unwrap())
            .into_iter()
            .zip(&before[index])
        {
            assert_point(frontend.mirror_point_position(point).unwrap(), *expected);
        }
    }
    let Segment::Line(guide) = frontend.mirror_segment(named_id(&frontend, "guide")).unwrap() else {
        panic!("Expected guide")
    };
    assert!(!guide.construction);
    assert_full_span(&frontend);
    ctx.close().await;
}

#[tokio::test]
async fn invalid_local_copy_edit_rolls_back_the_entire_automatic_materialization() {
    let elements = format!("{RIGID_CHAIN}\n  coincident([first.start, ORIGIN])\n");
    let (mut frontend, ctx, sketch) = seeded(
        "line(start = [0mm, 0mm], end = [0mm, 30mm], construction = true)",
        &elements,
    )
    .await;
    let sources = ["first", "second"].map(|name| named_id(&frontend, name)).to_vec();
    let guide = named_id(&frontend, "guide");
    frontend
        .pattern_segments(&ctx, Version(0), sketch, sources, guide, 3)
        .await
        .unwrap_or_else(fail_exec);
    let copy = group(&frontend).1.input[0][1];
    let Segment::Line(line) = frontend.mirror_segment(copy).unwrap() else {
        panic!("Expected copied line")
    };
    let end = line.end;
    let source = frontend.program.original_file_contents.clone();
    let graph = serde_json::to_value(&frontend.scene_graph).unwrap();
    let freedom = frontend.point_freedom_cache.clone();
    let number = |value| {
        Expr::Number(Number {
            value,
            units: NumericSuffix::Mm,
        })
    };
    let Err(error) = frontend
        .edit_segments(
            &ctx,
            Version(0),
            sketch,
            vec![ExistingSegmentCtor {
                id: end,
                ctor: SegmentCtor::Point(PointCtor {
                    position: Point2d {
                        x: number(100.0),
                        y: number(100.0),
                    },
                }),
            }],
        )
        .await
    else {
        panic!("A fixed endpoint conflicting with its retained joint was accepted")
    };
    assert!(
        error.error.to_string().to_lowercase().contains("conflict"),
        "Unexpected error: {:?}",
        error.error
    );
    assert_eq!(frontend.program.original_file_contents, source);
    assert_eq!(serde_json::to_value(&frontend.scene_graph).unwrap(), graph);
    assert_eq!(frontend.point_freedom_cache, freedom);
    assert_full_span(&frontend);
    ctx.close().await;
}

#[tokio::test]
async fn local_copy_shape_override_releases_one_mate_and_preserves_its_coincident_joint() {
    let (mut frontend, ctx, sketch) = seeded(
        "line(start = [0mm, 0mm], end = [0mm, 30mm], construction = true)",
        RIGID_CHAIN,
    )
    .await;
    let sources = ["first", "second"].map(|name| named_id(&frontend, name)).to_vec();
    let guide = named_id(&frontend, "guide");
    frontend
        .pattern_segments(&ctx, Version(0), sketch, sources, guide, 3)
        .await
        .unwrap_or_else(fail_exec);
    let (_, pattern) = group(&frontend);
    let names = pattern
        .input
        .iter()
        .map(|row| {
            row.iter()
                .map(|id| variable_name(&frontend, *id).unwrap())
                .collect::<Vec<_>>()
        })
        .collect::<Vec<_>>();
    let before = names
        .iter()
        .map(|row| {
            row.iter()
                .map(|name| endpoints(&frontend, name).map(|point| frontend.mirror_point_position(point).unwrap()))
                .collect::<Vec<_>>()
        })
        .collect::<Vec<_>>();
    let point = endpoints(&frontend, &names[0][1])[0];
    let (source, _) = frontend
        .edit_segments(
            &ctx,
            Version(0),
            sketch,
            vec![ExistingSegmentCtor {
                id: point,
                ctor: SegmentCtor::Point(PointCtor {
                    position: variable_point([-2.0, 13.5]),
                }),
            }],
        )
        .await
        .unwrap_or_else(fail_exec);
    assert!(!source.text.contains(" = pattern("));
    assert_eq!(
        frontend
            .scene_graph
            .objects
            .iter()
            .filter(|object| matches!(
                object.kind,
                ObjectKind::Constraint {
                    constraint: Constraint::PatternMate(_)
                }
            ))
            .count(),
        3
    );
    for (element, row) in names.iter().enumerate() {
        for (instance, name) in row.iter().enumerate() {
            for (endpoint, point) in endpoints(&frontend, name).into_iter().enumerate() {
                let actual = frontend.mirror_point_position(point).unwrap();
                if (element, instance, endpoint) == (0, 1, 0) {
                    assert_drag_moved(actual, before[element][instance][endpoint]);
                } else {
                    assert_point(actual, before[element][instance][endpoint]);
                }
            }
        }
    }
    for instance in 0..3 {
        assert_joint(
            &frontend,
            endpoints(&frontend, &names[0][instance])[1],
            endpoints(&frontend, &names[1][instance])[0],
        );
    }
    assert_healthy(&frontend);
    ctx.close().await;
}

fn endpoints(frontend: &FrontendState, name: &str) -> [ObjectId; 2] {
    match frontend.mirror_segment(named_id(frontend, name)).unwrap() {
        Segment::Line(line) => [line.start, line.end],
        Segment::Arc(arc) => [arc.start, arc.end],
        _ => panic!("Expected chain segment {name}"),
    }
}

fn coincident_connected(frontend: &FrontendState, a: ObjectId, b: ObjectId) -> bool {
    let mut reached = HashSet::from([Some(a)]);
    let mut pending = vec![Some(a)];
    while let Some(point) = pending.pop() {
        for object in &frontend.scene_graph.objects {
            let ObjectKind::Constraint {
                constraint: Constraint::Coincident(coincident),
            } = &object.kind
            else {
                continue;
            };
            let points = coincident
                .segments
                .iter()
                .map(|segment| match segment {
                    ConstraintSegment::Origin(_) => Some(None),
                    ConstraintSegment::Segment(id) if matches!(frontend.mirror_segment(*id), Ok(Segment::Point(_))) => {
                        Some(Some(*id))
                    }
                    _ => None,
                })
                .collect::<Option<Vec<_>>>();
            let Some(points) = points else { continue };
            if points.contains(&point) {
                for next in points {
                    if reached.insert(next) {
                        pending.push(next);
                    }
                }
            }
        }
    }
    reached.contains(&Some(b))
}

fn assert_joint(frontend: &FrontendState, a: ObjectId, b: ObjectId) {
    assert!(
        coincident_connected(frontend, a, b),
        "Missing explicit coincidence path {a:?} to {b:?}"
    );
    assert_point(
        frontend.mirror_point_position(a).unwrap(),
        frontend.mirror_point_position(b).unwrap(),
    );
}

#[tokio::test]
async fn count_twenty_one_break_reloads_and_drags_without_joining_touching_instances() {
    let (mut frontend, ctx, sketch) = seeded(
        "line(start = [0mm, 0mm], end = [40mm, 0mm], construction = true)",
        r#"
  first = line(start = [var 0mm, var 0mm], end = [var 2mm, var 0mm])
  second = line(start = [var 2mm, var 0mm], end = [var 3mm, var 1mm])
  coincident([first.end, second.start])
"#,
    )
    .await;
    let sources = ["first", "second"].map(|name| named_id(&frontend, name)).to_vec();
    let guide = named_id(&frontend, "guide");
    frontend
        .pattern_segments(&ctx, Version(0), sketch, sources, guide, 21)
        .await
        .unwrap_or_else(fail_exec);
    assert_full_span(&frontend);
    let (group_id, pattern) = group(&frontend);
    let names = pattern
        .input
        .iter()
        .map(|row| {
            row.iter()
                .map(|id| variable_name(&frontend, *id).unwrap())
                .collect::<Vec<_>>()
        })
        .collect::<Vec<_>>();
    let (source, _) = frontend
        .delete_objects(&ctx, Version(0), sketch, vec![group_id], vec![])
        .await
        .unwrap_or_else(fail_exec);
    let program = Program::parse(&source.text).unwrap().0.unwrap();
    let outcome = ctx
        .run_mock(&program, &MockConfig::default())
        .await
        .unwrap_or_else(fail_exec);
    frontend.program = program;
    frontend.update_state_after_exec(outcome, true);
    assert_eq!(
        frontend
            .scene_graph
            .objects
            .iter()
            .filter(|object| matches!(
                object.kind,
                ObjectKind::Constraint {
                    constraint: Constraint::PatternMate(_)
                }
            ))
            .count(),
        40
    );
    assert!(
        !coincident_connected(
            &frontend,
            endpoints(&frontend, &names[0][0])[1],
            endpoints(&frontend, &names[0][1])[0]
        ),
        "Touching instances were joined by coordinate equality"
    );
    let point = endpoints(&frontend, &names[0][0])[1];
    let before = frontend.mirror_point_position(point).unwrap();
    let target = [before[0] + 0.75, before[1] + 0.5];
    let number = |value| {
        Expr::Var(Number {
            value,
            units: NumericSuffix::Mm,
        })
    };
    frontend
        .edit_segments(
            &ctx,
            Version(0),
            sketch,
            vec![ExistingSegmentCtor {
                id: point,
                ctor: SegmentCtor::Point(PointCtor {
                    position: Point2d {
                        x: number(target[0]),
                        y: number(target[1]),
                    },
                }),
            }],
        )
        .await
        .unwrap_or_else(fail_exec);
    frontend
        .execute_mock(&ctx, Version(0), sketch)
        .await
        .unwrap_or_else(fail_exec);
    assert_drag_moved(
        frontend
            .mirror_point_position(endpoints(&frontend, &names[0][0])[1])
            .unwrap(),
        before,
    );
    for instance in 0..21 {
        assert_joint(
            &frontend,
            endpoints(&frontend, &names[0][instance])[1],
            endpoints(&frontend, &names[1][instance])[0],
        );
    }
    assert_healthy(&frontend);
    ctx.close().await;
}

#[tokio::test]
async fn break_and_member_or_guide_deletion_preserve_chain_topology_after_drag() {
    for operation in ["break", "source", "copy", "guide"] {
        let elements = r#"
  first = line(start = [var 0mm, var 0mm], end = [var 4mm, var 0mm])
  middle = arc(start = [var 4mm, var 0mm], end = [var 6mm, var 2mm], center = [var 4mm, var 2mm])
  last = line(start = [var 6mm, var 2mm], end = [var 6mm, var 6mm])
  unrelated = point(at = [var 4mm, var 0mm])
  coincident([first.end, middle.start])
  coincident([middle.end, last.start])
  tangent([first, middle])
  tangent([middle, last])
"#;
        let (mut frontend, ctx, sketch) = seeded(
            "line(start = [0mm, 0mm], end = [0mm, 30mm], construction = true)",
            elements,
        )
        .await;
        let sources = ["first", "middle", "last"]
            .map(|name| named_id(&frontend, name))
            .to_vec();
        let guide = named_id(&frontend, "guide");
        frontend
            .pattern_segments(&ctx, Version(0), sketch, sources, guide, 3)
            .await
            .unwrap_or_else(fail_exec);
        let (group_id, pattern) = group(&frontend);
        let names = pattern
            .input
            .iter()
            .map(|row| {
                row.iter()
                    .map(|id| variable_name(&frontend, *id).unwrap())
                    .collect::<Vec<_>>()
            })
            .collect::<Vec<_>>();
        let (constraints, segments) = match operation {
            "break" => (vec![group_id], vec![]),
            "source" => (vec![], vec![pattern.input[1][0]]),
            "copy" => (vec![], vec![pattern.input[1][1]]),
            "guide" => (vec![], vec![guide]),
            _ => unreachable!(),
        };
        frontend
            .delete_objects(&ctx, Version(0), sketch, constraints, segments)
            .await
            .unwrap_or_else(fail_exec);
        assert!(!frontend.scene_graph.objects.iter().any(|object| matches!(
            object.kind,
            ObjectKind::Constraint {
                constraint: Constraint::Pattern(_)
            }
        )));
        let mates = frontend
            .scene_graph
            .objects
            .iter()
            .filter(|object| {
                matches!(
                    object.kind,
                    ObjectKind::Constraint {
                        constraint: Constraint::PatternMate(_)
                    }
                )
            })
            .count();
        assert_eq!(
            mates,
            match operation {
                "break" => 6,
                "source" => 4,
                "copy" => 5,
                "guide" => 0,
                _ => unreachable!(),
            }
        );
        let drag_name = if operation == "guide" {
            &names[0][1]
        } else {
            &names[0][0]
        };
        let point = endpoints(&frontend, drag_name)[1];
        let before = frontend.mirror_point_position(point).unwrap();
        let target = [before[0] + 1.25, before[1] - 0.5];
        let number = |value| {
            Expr::Var(Number {
                value,
                units: NumericSuffix::Mm,
            })
        };
        frontend
            .edit_segments(
                &ctx,
                Version(0),
                sketch,
                vec![ExistingSegmentCtor {
                    id: point,
                    ctor: SegmentCtor::Point(PointCtor {
                        position: Point2d {
                            x: number(target[0]),
                            y: number(target[1]),
                        },
                    }),
                }],
            )
            .await
            .unwrap_or_else(fail_exec);
        frontend
            .execute_mock(&ctx, Version(0), sketch)
            .await
            .unwrap_or_else(fail_exec);
        assert_drag_moved(
            frontend
                .mirror_point_position(endpoints(&frontend, drag_name)[1])
                .unwrap(),
            before,
        );
        for instance in 0..3 {
            if (operation == "source" && instance == 0) || (operation == "copy" && instance == 1) {
                continue;
            }
            assert_joint(
                &frontend,
                endpoints(&frontend, &names[0][instance])[1],
                endpoints(&frontend, &names[1][instance])[0],
            );
            assert_joint(
                &frontend,
                endpoints(&frontend, &names[1][instance])[1],
                endpoints(&frontend, &names[2][instance])[0],
            );
        }
        assert!(!coincident_connected(
            &frontend,
            named_id(&frontend, "unrelated"),
            endpoints(&frontend, &names[0][0])[1]
        ));
        if operation != "guide" {
            let Segment::Line(guide) = frontend.mirror_segment(named_id(&frontend, "guide")).unwrap() else {
                unreachable!()
            };
            assert!(!coincident_connected(
                &frontend,
                endpoints(&frontend, &names[0][0])[0],
                guide.start
            ));
            assert!(!coincident_connected(
                &frontend,
                endpoints(&frontend, &names[0][2])[0],
                guide.end
            ));
        }
        assert_healthy(&frontend);
        ctx.close().await;
    }
}

#[tokio::test]
async fn circle_half_turn_preserves_reciprocal_joints_after_source_deletion() {
    for break_first in [false, true] {
        let elements = r#"
  first = line(start = [var 10mm, var 0mm], end = [var 1mm, var 0mm])
  second = line(start = [var -1mm, var 0mm], end = [var 0mm, var 2mm])
  instances = pattern([first, second], guide = guide, count = 2)
  coincident([first.end, instances[1][1].start])
"#;
        let (mut frontend, ctx, sketch) = seeded(
            "circle(start = [10mm, 0mm], center = [0mm, 0mm], construction = true)",
            elements,
        )
        .await;
        assert_full_span(&frontend);
        let copy_name = variable_name(&frontend, group(&frontend).1.input[0][1]).unwrap();
        assert!(!coincident_connected(
            &frontend,
            endpoints(&frontend, &copy_name)[1],
            endpoints(&frontend, "second")[0],
        ));
        if break_first {
            let (id, _) = group(&frontend);
            frontend
                .delete_objects(&ctx, Version(0), sketch, vec![id], vec![])
                .await
                .unwrap_or_else(fail_exec);
            assert_joint(
                &frontend,
                endpoints(&frontend, &copy_name)[1],
                endpoints(&frontend, "second")[0],
            );
        }
        let source = named_id(&frontend, "first");
        frontend
            .delete_objects(&ctx, Version(0), sketch, vec![], vec![source])
            .await
            .unwrap_or_else(fail_exec);
        assert_joint(
            &frontend,
            endpoints(&frontend, &copy_name)[1],
            endpoints(&frontend, "second")[0],
        );
        let point = endpoints(&frontend, &copy_name)[1];
        let before = frontend.mirror_point_position(point).unwrap();
        let target = [before[0] + 1.25, before[1] + 0.75];
        let number = |value| {
            Expr::Var(Number {
                value,
                units: NumericSuffix::Mm,
            })
        };
        frontend
            .edit_segments(
                &ctx,
                Version(0),
                sketch,
                vec![ExistingSegmentCtor {
                    id: point,
                    ctor: SegmentCtor::Point(PointCtor {
                        position: Point2d {
                            x: number(target[0]),
                            y: number(target[1]),
                        },
                    }),
                }],
            )
            .await
            .unwrap_or_else(fail_exec);
        frontend
            .execute_mock(&ctx, Version(0), sketch)
            .await
            .unwrap_or_else(fail_exec);
        assert_drag_moved(
            frontend
                .mirror_point_position(endpoints(&frontend, &copy_name)[1])
                .unwrap(),
            before,
        );
        assert_joint(
            &frontend,
            endpoints(&frontend, &copy_name)[1],
            endpoints(&frontend, "second")[0],
        );
        assert_healthy(&frontend);
        ctx.close().await;
    }
}
