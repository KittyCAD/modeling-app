use super::*;
use crate::execution::ExecOutcome;
use crate::execution::MockConfig;

mod placement;

async fn execute(code: &str) -> ExecOutcome {
    let program = crate::Program::parse_no_errs(code).unwrap();
    let context = crate::ExecutorContext::new_mock(None).await;
    let result = context.run_mock(&program, &MockConfig::default()).await;
    context.close().await;
    let outcome = result.unwrap_or_else(|error| panic!("{:?}\n{code}", error.error));
    assert!(
        !outcome.issues.iter().any(|issue| issue.is_err()),
        "{:?}\n{code}",
        outcome.issues
    );
    for object in &outcome.scene_objects {
        if let ObjectKind::Segment {
            segment: kcl_api::Segment::Point(point),
        } = &object.kind
        {
            assert_ne!(point.freedom, kcl_api::Freedom::Conflict, "{object:?}\n{code}");
        }
    }
    outcome
}

fn mm(number: Number) -> f64 {
    number.value
        * match number.units {
            kcl_api::NumericSuffix::Mm => 1.0,
            kcl_api::NumericSuffix::Cm => 10.0,
            kcl_api::NumericSuffix::M => 1000.0,
            kcl_api::NumericSuffix::Inch => 25.4,
            _ => panic!("Unexpected test unit {number:?}"),
        }
}

fn point(outcome: &ExecOutcome, id: ObjectId) -> [f64; 2] {
    let ObjectKind::Segment {
        segment: kcl_api::Segment::Point(point),
    } = &outcome.scene_objects[id.0].kind
    else {
        panic!("Expected point {id:?}");
    };
    [mm(point.position.x), mm(point.position.y)]
}

fn group(outcome: &ExecOutcome) -> &SketchPattern {
    outcome
        .scene_objects
        .iter()
        .find_map(|object| match &object.kind {
            ObjectKind::Constraint {
                constraint: Constraint::Pattern(pattern),
            } => Some(pattern),
            _ => None,
        })
        .unwrap()
}

fn close(a: [f64; 2], b: [f64; 2]) {
    assert!((a[0] - b[0]).abs().max((a[1] - b[1]).abs()) < 1e-6, "{a:?} != {b:?}");
}

#[tokio::test]
async fn line_guide_uses_live_endpoint_dimensions_before_or_after_pattern() {
    for after in [false, true] {
        for unit in ["mm", "in", "m"] {
            let dimension = "coincident([guide.end, [20mm, 8mm]])";
            let code = format!(
                r#"@settings(kclVersion = 3.0, defaultLengthUnit = {unit})
profile = sketch(on = XY) {{
  guide = line(start = [0mm, 0mm], end = [var 10mm, var 0mm], construction = true)
  original = point(at = [0mm, 0mm])
  {}
  instances = pattern([original], guide = guide, count = 3)
  {}
}}
"#,
                if after { "" } else { dimension },
                if after { dimension } else { "" }
            );
            let outcome = execute(&code).await;
            let pattern = group(&outcome);
            close(point(&outcome, pattern.input[0][0]), [0.0, 0.0]);
            close(point(&outcome, pattern.input[0][1]), [10.0, 4.0]);
            close(point(&outcome, pattern.input[0][2]), [20.0, 8.0]);
            assert_eq!(
                outcome
                    .scene_objects
                    .iter()
                    .filter(|object| matches!(object.kind, ObjectKind::Segment { .. }))
                    .count(),
                6
            );
        }
    }
}

#[tokio::test]
async fn explicitly_connected_circle_instances_drive_the_live_guide_radius() {
    for unit in ["mm", "in", "m"] {
        let code = format!(
            r#"@settings(kclVersion = 3.0, defaultLengthUnit = {unit})
profile = sketch(on = XY) {{
  guide = circle(start = [var 10mm, var 0mm], center = [0mm, 0mm], construction = true)
  original = point(at = [var 10mm, var 0mm])
  horizontal([guide.center, guide.start])
  coincident([original, guide.start])
  instances = pattern([original], guide = guide, count = 4)
  distance([original, instances[1][0]]) == 20mm
}}
"#
        );
        let outcome = execute(&code).await;
        let pattern = group(&outcome);
        let radius = 20.0 / std::f64::consts::SQRT_2;
        for (id, expected) in
            pattern.input[0]
                .iter()
                .zip([[radius, 0.0], [0.0, radius], [-radius, 0.0], [0.0, -radius]])
        {
            close(point(&outcome, *id), expected);
        }
        let ObjectKind::Segment {
            segment: kcl_api::Segment::Circle(guide),
        } = &outcome.scene_objects[pattern.guide.0].kind
        else {
            panic!("Expected circle guide");
        };
        close(point(&outcome, guide.start), [radius, 0.0]);
    }
}

#[tokio::test]
async fn neighboring_arc_instances_drive_the_live_guide_sweep() {
    for clockwise in [false, true] {
        for (divisions, sweep) in [
            (2_u32, 2.0 * std::f64::consts::PI / 3.0),
            (5_u32, 3.0 * std::f64::consts::FRAC_PI_2),
        ] {
            let sign = if clockwise { -1.0 } else { 1.0 };
            let direction = if clockwise { ", direction = CW" } else { "" };
            let chord = 20.0 * libm::sin(sweep / (2.0 * f64::from(divisions)));
            let count = divisions + 1;
            let code = format!(
                r#"@settings(kclVersion = 3.0)
profile = sketch(on = XY) {{
  guide = arc(start = [10mm, 0mm], end = [var 0mm, var {}mm], center = [0mm, 0mm], construction = true{direction})
  original = point(at = [var 10mm, var 0mm])
  coincident([original, [10mm, 0mm]])
  radius(guide) == 10mm
  instances = pattern([original], guide = guide, count = {count})
  distance([original, instances[1][0]]) == {chord}mm
}}
"#,
                10.0 * sign
            );
            let outcome = execute(&code).await;
            let pattern = group(&outcome);
            for (index, id) in pattern.input[0].iter().enumerate() {
                let angle = sign * sweep * index as f64 / f64::from(divisions);
                let (sin, cos) = libm::sincos(angle);
                close(point(&outcome, *id), [10.0 * cos, 10.0 * sin]);
            }
            let ObjectKind::Segment {
                segment: kcl_api::Segment::Arc(guide),
            } = &outcome.scene_objects[pattern.guide.0].kind
            else {
                panic!("Expected arc guide");
            };
            let (sin, cos) = libm::sincos(sign * sweep);
            close(point(&outcome, guide.end), [10.0 * cos, 10.0 * sin]);
        }
    }
}

#[tokio::test]
async fn fixed_off_guide_source_keeps_its_position() {
    let outcome = execute(
        r#"@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  guide = line(start = [0mm, 0mm], end = [12mm, 0mm], construction = true)
  original = line(start = [5mm, 5mm], end = [6mm, 5mm])
  pattern([original], guide = guide, count = 2)
}
"#,
    )
    .await;
    for (id, x) in group(&outcome).input[0].iter().zip([5.0, 17.0]) {
        let ObjectKind::Segment {
            segment: kcl_api::Segment::Line(line),
        } = &outcome.scene_objects[id.0].kind
        else {
            panic!("Expected line")
        };
        close(point(&outcome, line.start), [x, 5.0]);
        close(point(&outcome, line.end), [x + 1.0, 5.0]);
    }
}

#[tokio::test]
async fn line_guide_translates_circle_without_relocating_its_source_center() {
    let outcome = execute(
        r#"@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  guide = line(start = [10mm, 4mm], end = [22mm, 4mm], construction = true)
  original = circle(start = [3mm, 7mm], center = [2mm, 7mm])
  instances = pattern([original], guide = guide, count = 3)
}
"#,
    )
    .await;
    for (id, x) in group(&outcome).input[0].iter().zip([2.0, 8.0, 14.0]) {
        let ObjectKind::Segment {
            segment: kcl_api::Segment::Circle(circle),
        } = &outcome.scene_objects[id.0].kind
        else {
            panic!("Expected patterned circle");
        };
        close(point(&outcome, circle.center), [x, 7.0]);
        close(point(&outcome, circle.start), [x + 1.0, 7.0]);
    }
}

#[tokio::test]
async fn twenty_independent_mates_reuse_a_single_live_line_guide() {
    let mut code = "@settings(kclVersion = 3.0)\nprofile = sketch(on = XY) {\n  guide = line(start = [0mm, 0mm], end = [var 40mm, var 0mm], construction = true)\n  original = point(at = [0mm, 0mm])\n".to_owned();
    for index in 1..=20 {
        code.push_str(&format!("  copy{index} = point(at = [var {}mm, var 0mm])\n  patternMate([original, copy{index}], guide = guide, fraction = [{index}, 20])\n",index*2));
    }
    code.push_str("  coincident([guide.end, [60mm, 20mm]])\n}\n");
    let outcome = execute(&code).await;
    let mates = outcome
        .scene_objects
        .iter()
        .filter_map(|object| match &object.kind {
            ObjectKind::Constraint {
                constraint: Constraint::PatternMate(mate),
            } => Some(mate),
            _ => None,
        })
        .collect::<Vec<_>>();
    assert_eq!(mates.len(), 20);
    for mate in mates {
        let fraction = f64::from(mate.fraction[0]) / f64::from(mate.fraction[1]);
        close(point(&outcome, mate.input[1]), [60.0 * fraction, 20.0 * fraction]);
    }
    assert_eq!(
        outcome
            .scene_objects
            .iter()
            .filter(|object| matches!(object.kind, ObjectKind::Segment { .. }))
            .count(),
        24
    );
}

#[tokio::test]
async fn guide_pattern_validation_rejects_invalid_inputs() {
    for (statement, expected) in [
        (
            "pattern([a], guide = a, count = 2)",
            "guide must be a line, arc, or circle",
        ),
        ("patternMate([a, edge], guide = guide, fraction = [1, 2])", "same kind"),
        ("patternMate([a, b], guide = guide, fraction = [0, 2])", "integer index"),
        (
            "patternMate([a, b], guide = circular, fraction = [2, 2])",
            "index < divisions",
        ),
        ("pattern([a, a], guide = guide, count = 2)", "only occur once"),
        ("pattern([a], guide = guide, count = 1)", "integer from 2 to 100"),
        ("pattern([a], guide = guide, count = 2.5)", "integer from 2 to 100"),
    ] {
        let code = format!(
            r#"@settings(kclVersion = 3.0)
profile = sketch(on = XY) {{
  guide = line(start = [0mm, 0mm], end = [10mm, 0mm], construction = true)
  circular = circle(start = [10mm, 0mm], center = [0mm, 0mm], construction = true)
  a = point(at = [var 0mm, var 0mm])
  b = point(at = [var 1mm, var 0mm])
  edge = line(start = [var 0mm, var 0mm], end = [var 1mm, var 0mm])
  {statement}
}}
"#
        );
        let program = crate::Program::parse_no_errs(&code).unwrap();
        let context = crate::ExecutorContext::new_mock(None).await;
        let result = context.run_mock(&program, &MockConfig::default()).await;
        context.close().await;
        let error = match result {
            Err(error) => error.error,
            Ok(outcome) => panic!(
                "Expected rejection for {statement}; got {} objects and {} issues: {:?}",
                outcome.scene_objects.len(),
                outcome.issues.len(),
                outcome
                    .issues
                    .iter()
                    .take(3)
                    .map(|issue| issue.message.chars().take(160).collect::<String>())
                    .collect::<Vec<_>>()
            ),
        };
        assert!(error.message().contains(expected), "{error:?}\n{statement}");
    }
}

#[tokio::test]
async fn generator_returns_instance_major_mixed_geometry_with_distinct_owners() {
    use crate::KclValueView;

    let outcome = execute(r#"@settings(kclVersion = 3.0, experimentalFeatures = allow)
profile = sketch(on = XY) {
  guide = line(start = [0mm, 0mm], end = [20mm, 0mm], construction = true)
  edge = line(start = [var 0mm, var 0mm], end = [var 1mm, var 0mm], construction = true)
  curved = arc(start = [var 1mm, var 0mm], end = [var 2mm, var 1mm], center = [var 1mm, var 1mm], direction = CW)
  round = circle(start = [var 5mm, var 1mm], center = [var 4mm, var 1mm], construction = true)
  marker = point(at = [var 6mm, var 2mm])
  smooth = controlPointSpline(points = [[var 0mm, var 3mm], [var 1mm, var 4mm], [var 2mm, var 3mm]], construction = true)
  instances = pattern([edge, curved, round, marker, smooth], guide = guide, count = 3)
  horizontalDistance([instances[1][0].start, instances[2][0].start]) == 10mm
}
"#).await;
    let pattern = group(&outcome);
    assert_eq!(pattern.input.len(), 5);
    assert_eq!(
        pattern.input.iter().flatten().copied().collect::<BTreeSet<_>>().len(),
        15
    );
    let KclValueView::Object { value: profile, .. } = &outcome.variables["profile"] else {
        panic!("Expected sketch variables")
    };
    let KclValueView::HomArray { value: instances } = &profile["instances"] else {
        panic!("Expected instance array")
    };
    assert_eq!(instances.len(), 3);
    for (instance_index, instance) in instances.iter().enumerate() {
        let KclValueView::HomArray { value: elements } = instance else {
            panic!("Expected source array")
        };
        assert_eq!(elements.len(), 5);
        for (source_index, element) in elements.iter().enumerate() {
            let KclValueView::Segment { value } = element else {
                panic!("Expected solved segment")
            };
            let id = pattern.input[source_index][instance_index];
            assert_eq!(
                value
                    .pointer("/repr/Solved/segment/objectId")
                    .and_then(serde_json::Value::as_u64),
                Some(id.0 as u64)
            );
            let ObjectKind::Segment { segment } = &outcome.scene_objects[id.0].kind else {
                panic!("Expected scene segment")
            };
            let expected_construction = [true, false, true, false, true][source_index];
            let owned_points = match segment {
                kcl_api::Segment::Point(point) => {
                    assert!(point.owner.is_none());
                    Vec::new()
                }
                kcl_api::Segment::Line(line) => {
                    assert_eq!(line.construction, expected_construction);
                    vec![line.start, line.end]
                }
                kcl_api::Segment::Arc(arc) => {
                    assert_eq!(arc.direction, kcl_api::ArcDirection::Cw);
                    assert_eq!(arc.construction, expected_construction);
                    vec![arc.start, arc.end, arc.center]
                }
                kcl_api::Segment::Circle(circle) => {
                    assert_eq!(circle.construction, expected_construction);
                    vec![circle.start, circle.center]
                }
                kcl_api::Segment::ControlPointSpline(spline) => {
                    assert_eq!(spline.degree, 2);
                    assert_eq!(spline.construction, expected_construction);
                    spline.controls.clone()
                }
            };
            for point_id in owned_points {
                let ObjectKind::Segment {
                    segment: kcl_api::Segment::Point(point),
                } = &outcome.scene_objects[point_id.0].kind
                else {
                    panic!("Expected owned point")
                };
                assert_eq!(point.owner, Some(id));
            }
            if instance_index > 0 {
                assert!(matches!(
                    outcome.scene_objects[id.0].source,
                    kcl_api::SourceRef::Simple { node_path: None, .. }
                ));
            }
        }
    }
}

#[tokio::test]
async fn neighboring_rigid_profiles_drive_a_major_arc_sweep() {
    let outcome = execute(
        r#"@settings(defaultLengthUnit = mm, kclVersion = 3.0)
profile = sketch(on = XY) {
  guide = arc(start = [35mm, 0mm], end = [var 20mm, var 15mm], center = [20mm, 0mm], construction = true)
  first = line(start = [var 35mm, var 0mm], end = [var 39mm, var 0mm])
  middle = arc(start = [var 39mm, var 0mm], end = [var 41mm, var 2mm], center = [var 39mm, var 2mm])
  last = line(start = [var 41mm, var 2mm], end = [var 41mm, var 6mm])
  coincident([first.end, middle.start])
  coincident([middle.end, last.start])
  tangent([first, middle])
  tangent([middle, last])
  coincident([first.start, [35mm, 0mm]])
  horizontalDistance([first.start, first.end]) == 4mm
  verticalDistance([first.start, first.end]) == 0mm
  radius(middle) == 2mm
  horizontalDistance([middle.start, middle.center]) == 0mm
  verticalDistance([middle.start, middle.center]) == 2mm
  horizontalDistance([middle.center, middle.end]) == 2mm
  verticalDistance([middle.center, middle.end]) == 0mm
  horizontalDistance([last.start, last.end]) == 0mm
  verticalDistance([last.start, last.end]) == 4mm
  instances = pattern([first, middle, last], guide = guide, count = 6)
  distance([first.start, instances[1][0].start]) == 13.619714992186402mm
}
"#,
    )
    .await;
    let point_ids = |id: ObjectId| match &outcome.scene_objects[id.0].kind {
        ObjectKind::Segment {
            segment: kcl_api::Segment::Line(line),
        } => vec![line.start, line.end],
        ObjectKind::Segment {
            segment: kcl_api::Segment::Arc(arc),
        } => vec![arc.start, arc.end, arc.center],
        _ => panic!("Expected a line or arc"),
    };
    let pattern = group(&outcome);
    assert_eq!(pattern.input.len(), 3);
    let ObjectKind::Segment {
        segment: kcl_api::Segment::Arc(guide),
    } = &outcome.scene_objects[pattern.guide.0].kind
    else {
        panic!("Expected arc guide")
    };
    close(point(&outcome, guide.center), [20.0, 0.0]);
    close(point(&outcome, guide.start), [35.0, 0.0]);
    close(point(&outcome, guide.end), [20.0, -15.0]);
    for (row, original) in pattern.input.iter().zip([
        vec![[35.0, 0.0], [39.0, 0.0]],
        vec![[39.0, 0.0], [41.0, 2.0], [39.0, 2.0]],
        vec![[41.0, 2.0], [41.0, 6.0]],
    ]) {
        assert_eq!(row.len(), 6);
        for (index, segment) in row.iter().enumerate() {
            let (sin, cos) = libm::sincos(3.0 * std::f64::consts::FRAC_PI_2 * index as f64 / 5.0);
            for (id, source) in point_ids(*segment).into_iter().zip(&original) {
                close(
                    point(&outcome, id),
                    [
                        20.0 + cos * (source[0] - 20.0) - sin * source[1],
                        sin * (source[0] - 20.0) + cos * source[1],
                    ],
                );
            }
        }
    }
    for index in 0..6 {
        let first = point_ids(pattern.input[0][index]);
        let middle = point_ids(pattern.input[1][index]);
        let last = point_ids(pattern.input[2][index]);
        for [a, b] in [[first[1], middle[0]], [middle[1], last[0]]] {
            close(point(&outcome, a), point(&outcome, b));
            if index == 0 {
                assert!(outcome.scene_objects.iter().any(|object| matches!(&object.kind,
                    ObjectKind::Constraint { constraint: Constraint::Coincident(joint) }
                    if joint.segments.contains(&a.into()) && joint.segments.contains(&b.into()))));
            }
        }
    }
}

#[tokio::test]
async fn materialized_curve_mates_keep_declared_anchor_joints_without_degenerate_warnings() {
    use crate::KclValueView;

    for circle in [false, true] {
        for connection in 0..3 {
            let start = if connection == 2 { 0.0 } else { 44.0 };
            let center = [start - 24.0, 0.0];
            let divisions = if circle { 6 } else { 5 };
            let sweep = if circle {
                std::f64::consts::TAU
            } else {
                std::f64::consts::FRAC_PI_2
            };
            let original = [
                vec![[start, 0.0], [start + 4.0, 0.0]],
                vec![[start + 4.0, 0.0], [start + 6.0, 2.0], [start + 4.0, 2.0]],
                vec![[start + 6.0, 2.0], [start + 6.0, 6.0]],
            ];
            let transform = |point: [f64; 2], index: usize| {
                let (sin, cos) = libm::sincos(sweep * index as f64 / f64::from(divisions));
                [
                    center[0] + cos * (point[0] - center[0]) - sin * point[1],
                    sin * (point[0] - center[0]) + cos * point[1],
                ]
            };
            let position = |point: [f64; 2]| format!("[var {}mm, var {}mm]", point[0], point[1]);
            let guide = if circle {
                format!(
                    "circle(start = [{start}mm, 0mm], center = [{}mm, 0mm], construction = true)",
                    center[0]
                )
            } else {
                format!(
                    "arc(start = [{start}mm, 0mm], end = [{}mm, 24mm], center = [{}mm, 0mm], construction = true)",
                    center[0], center[0]
                )
            };
            let mut code = format!(
                r#"@settings(kclVersion = 3.0)
profile = sketch(on = XY) {{
  guide = {guide}
  first = line(start = {}, end = {})
  middle = arc(start = {}, end = {}, center = {})
  last = line(start = {}, end = {})
  coincident([first.end, middle.start])
  coincident([middle.end, last.start])
  tangent([first, middle])
  tangent([middle, last])
  horizontalDistance([first.start, first.end]) == 4mm
  verticalDistance([first.start, first.end]) == 0mm
  radius(middle) == 2mm
  horizontalDistance([middle.start, middle.center]) == 0mm
  verticalDistance([middle.start, middle.center]) == 2mm
  horizontalDistance([middle.center, middle.end]) == 2mm
  verticalDistance([middle.center, middle.end]) == 0mm
  horizontalDistance([last.start, last.end]) == 0mm
  verticalDistance([last.start, last.end]) == 4mm
"#,
                position(original[0][0]),
                position(original[0][1]),
                position(original[1][0]),
                position(original[1][1]),
                position(original[1][2]),
                position(original[2][0]),
                position(original[2][1])
            );
            let mut dragged = transform(original[0][0], 1);
            dragged[0] += 1.0;
            dragged[1] -= 0.5;
            for index in 1..6 {
                code.push_str(&format!("  line{index} = line(start = {}, end = {})\n  arc{index} = arc(start = {}, end = {}, center = {})\n  last{index} = line(start = {}, end = {})\n", position(if index == 1 { dragged } else { transform(original[0][0], index) }), position(transform(original[0][1], index)), position(transform(original[1][0], index)), position(transform(original[1][1], index)), position(transform(original[1][2], index)), position(transform(original[2][0], index)), position(transform(original[2][1], index))));
                code.push_str(&format!("  coincident([line{index}.end, arc{index}.start])\n  coincident([arc{index}.end, last{index}.start])\n"));
            }
            code.push_str(&match connection {
                0 => "  coincident([first.start, guide.start])\n".to_owned(),
                1 => format!("  bridge = point(at = {})\n  coincident([first.start, bridge])\n  coincident([bridge, guide.start])\n", position([start, 0.0])),
                _ => "  coincident([first.start, ORIGIN])\n  coincident([guide.start, ORIGIN])\n".to_owned(),
            });
            code.push_str(&format!(
                "  coincident([line1.start, [{}mm, {}mm]])\n",
                dragged[0], dragged[1]
            ));
            for index in 1..6 {
                if index != 1 {
                    code.push_str(&format!(
                        "  patternMate([first, line{index}], guide = guide, fraction = [{index}, {divisions}])\n"
                    ));
                }
                code.push_str(&format!("  patternMate([middle, arc{index}], guide = guide, fraction = [{index}, {divisions}])\n  patternMate([last, last{index}], guide = guide, fraction = [{index}, {divisions}])\n"));
            }
            code.push_str("}\n");
            let outcome = execute(&code).await;
            assert!(
                !outcome
                    .issues
                    .iter()
                    .any(|issue| issue.message.to_ascii_lowercase().contains("degenerate")),
                "Unexpected degeneracy: {:?}",
                outcome.issues.iter().map(|issue| &issue.message).collect::<Vec<_>>()
            );
            assert_eq!(
                outcome
                    .scene_objects
                    .iter()
                    .filter(|object| matches!(
                        object.kind,
                        ObjectKind::Constraint {
                            constraint: Constraint::PatternMate(_)
                        }
                    ))
                    .count(),
                14
            );
            let KclValueView::Object { value: variables, .. } = &outcome.variables["profile"] else {
                panic!("Expected sketch variables")
            };
            let named_points = |name: &str| {
                let KclValueView::Segment { value } = &variables[name] else {
                    panic!("Expected segment {name}")
                };
                let id = value
                    .pointer("/repr/Solved/segment/objectId")
                    .and_then(serde_json::Value::as_u64)
                    .unwrap() as usize;
                match &outcome.scene_objects[id].kind {
                    ObjectKind::Segment {
                        segment: kcl_api::Segment::Line(line),
                    } => vec![line.start, line.end],
                    ObjectKind::Segment {
                        segment: kcl_api::Segment::Arc(arc),
                    } => vec![arc.start, arc.end, arc.center],
                    _ => panic!("Expected line or arc"),
                }
            };
            for index in 0..6 {
                let names = if index == 0 {
                    ["first".to_owned(), "middle".to_owned(), "last".to_owned()]
                } else {
                    [format!("line{index}"), format!("arc{index}"), format!("last{index}")]
                };
                for (source, name) in names.iter().enumerate() {
                    for (point_index, id) in named_points(name).into_iter().enumerate() {
                        let expected = if index == 1 && source == 0 && point_index == 0 {
                            dragged
                        } else {
                            transform(original[source][point_index], index)
                        };
                        close(point(&outcome, id), expected);
                    }
                }
                close(
                    point(&outcome, named_points(&names[0])[1]),
                    point(&outcome, named_points(&names[1])[0]),
                );
                close(
                    point(&outcome, named_points(&names[1])[1]),
                    point(&outcome, named_points(&names[2])[0]),
                );
            }
        }
    }
}
