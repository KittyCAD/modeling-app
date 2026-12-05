use super::*;

#[tokio::test]
async fn materialized_floating_lines_ignore_rounded_copy_guesses_without_ordinary_constraints() {
    let mut code = "@settings(kclVersion = 3.0)\nprofile = sketch(on = XY) {\n  guide = line(start = [var 10mm, var -5mm], end = [var 70.01mm, var -5mm], construction = true)\n  edge = line(start = [var -36mm, var 4mm], end = [var -29.73mm, var 6.15mm])\n".to_owned();
    for index in 1..4 {
        let offset = 60.01 * f64::from(index) / 3.0;
        code.push_str(&format!("  copy{index} = line(start = [var {:.2}mm, var 4mm], end = [var {:.2}mm, var 6.15mm])\n  patternMate([edge, copy{index}], guide = guide, fraction = [{index}, 3])\n", -36.0 + offset, -29.73 + offset));
    }
    code.push_str("}\n");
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
    assert_eq!(mates.len(), 3);
    let source = defining_points(&outcome, mates[0].input[0]);
    close(point(&outcome, source[0]), [-36.0, 4.0]);
    close(point(&outcome, source[1]), [-29.73, 6.15]);
    let guide = defining_points(&outcome, mates[0].guide);
    close(point(&outcome, guide[0]), [10.0, -5.0]);
    close(point(&outcome, guide[1]), [70.01, -5.0]);
    for mate in mates {
        let offset = 60.01 * f64::from(mate.fraction[0]) / 3.0;
        let copy = defining_points(&outcome, mate.input[1]);
        close(point(&outcome, copy[0]), [-36.0 + offset, 4.0]);
        close(point(&outcome, copy[1]), [-29.73 + offset, 6.15]);
    }
}

#[tokio::test]
async fn changing_a_line_guide_dimension_preserves_a_floating_source_frame() {
    for unit in ["mm", "in", "m"] {
        for after in [false, true] {
            let dimension = "coincident([guide.end, [100mm, -5mm]])";
            let outcome = execute(&format!(
                r#"@settings(kclVersion = 3.0, defaultLengthUnit = {unit})
profile = sketch(on = XY) {{
  guide = line(start = [10mm, -5mm], end = [var 70mm, var -5mm], construction = true)
  edge = line(start = [var -36mm, var 4mm], end = [var -29.73mm, var 6.15mm])
  {}
  instances = pattern([edge], guide = guide, count = 4)
  {}
}}
"#,
                if after { "" } else { dimension },
                if after { dimension } else { "" }
            ))
            .await;
            no_degenerate_warnings(&outcome);
            for (instance, id) in group(&outcome).input[0].iter().enumerate() {
                let points = defining_points(&outcome, *id);
                close(point(&outcome, points[0]), [-36.0 + 30.0 * instance as f64, 4.0]);
                close(point(&outcome, points[1]), [-29.73 + 30.0 * instance as f64, 6.15]);
            }
        }
    }
}

fn defining_points(outcome: &ExecOutcome, id: ObjectId) -> Vec<ObjectId> {
    let ObjectKind::Segment { segment } = &outcome.scene_objects[id.0].kind else {
        panic!("Expected segment")
    };
    match segment {
        kcl_api::Segment::Point(_) => vec![id],
        kcl_api::Segment::Line(line) => vec![line.start, line.end],
        kcl_api::Segment::Arc(arc) => vec![arc.start, arc.end, arc.center],
        kcl_api::Segment::Circle(circle) => vec![circle.start, circle.center],
        kcl_api::Segment::ControlPointSpline(spline) => spline.controls.clone(),
    }
}

fn no_degenerate_warnings(outcome: &ExecOutcome) {
    assert!(
        !outcome
            .issues
            .iter()
            .any(|issue| issue.message.to_ascii_lowercase().contains("degenerate")),
        "{:?}",
        outcome
            .issues
            .iter()
            .take(8)
            .map(|issue| &issue.message)
            .collect::<Vec<_>>()
    );
}

#[tokio::test]
async fn fixed_off_guide_line_arc_and_circle_sources_keep_their_original_placement() {
    for unit in ["mm", "in", "m"] {
        for (guide, sweep, circle) in [
            (
                "line(start = [30mm, 20mm], end = [42mm, 26mm], construction = true)",
                0.0,
                false,
            ),
            (
                "arc(start = [30mm, 20mm], end = [20mm, 30mm], center = [20mm, 20mm], construction = true)",
                std::f64::consts::FRAC_PI_2,
                false,
            ),
            (
                "circle(start = [30mm, 20mm], center = [20mm, 20mm], construction = true)",
                std::f64::consts::TAU,
                true,
            ),
        ] {
            let outcome = execute(&format!(
                r#"@settings(kclVersion = 3.0, defaultLengthUnit = {unit})
profile = sketch(on = XY) {{
  guide = {guide}
  edge = line(start = [4mm, 5mm], end = [6mm, 6mm])
  curved = arc(start = [8mm, 5mm], end = [9mm, 6mm], center = [8mm, 6mm])
  round = circle(start = [3mm, 10mm], center = [2mm, 10mm])
  instances = pattern([edge, curved, round], guide = guide, count = 3)
}}
"#
            ))
            .await;
            no_degenerate_warnings(&outcome);
            for (row, original) in group(&outcome).input.iter().zip([
                vec![[4.0, 5.0], [6.0, 6.0]],
                vec![[8.0, 5.0], [9.0, 6.0], [8.0, 6.0]],
                vec![[3.0, 10.0], [2.0, 10.0]],
            ]) {
                for (instance, id) in row.iter().enumerate() {
                    let fraction = instance as f64 / if circle { 3.0 } else { 2.0 };
                    let (sin, cos) = libm::sincos(sweep * fraction);
                    for (id, source) in defining_points(&outcome, *id).into_iter().zip(&original) {
                        let expected = if sweep == 0.0 {
                            [source[0] + 12.0 * fraction, source[1] + 6.0 * fraction]
                        } else {
                            [
                                20.0 + cos * (source[0] - 20.0) - sin * (source[1] - 20.0),
                                20.0 + sin * (source[0] - 20.0) + cos * (source[1] - 20.0),
                            ]
                        };
                        close(point(&outcome, id), expected);
                    }
                }
            }
        }
    }
}

#[tokio::test]
async fn a_source_at_the_rotation_center_is_warning_free_and_can_leave_the_center() {
    for unit in ["mm", "m"] {
        for circle in [false, true] {
            for move_source in [false, true] {
                let guide = if circle {
                    "circle(start = [6.09mm, 0mm], center = [0mm, 0mm], construction = true)"
                } else {
                    "arc(start = [6.09mm, 0mm], end = [0mm, 6.09mm], center = [0mm, 0mm], construction = true)"
                };
                let moved = if move_source {
                    "coincident([edge.start, [0mm, 2mm]])"
                } else {
                    ""
                };
                let outcome = execute(&format!(
                    r#"@settings(kclVersion = 3.0, defaultLengthUnit = {unit})
profile = sketch(on = XY) {{
  guide = {guide}
  edge = line(start = [var 0mm, var 0mm], end = [-7.39mm, 0mm])
  instances = pattern([edge], guide = guide, count = 4)
  {moved}
}}
"#
                ))
                .await;
                no_degenerate_warnings(&outcome);
                let source = [[0.0, if move_source { 2.0 } else { 0.0 }], [-7.39, 0.0]];
                let sweep = if circle {
                    std::f64::consts::TAU
                } else {
                    std::f64::consts::FRAC_PI_2
                };
                for (instance, id) in group(&outcome).input[0].iter().enumerate() {
                    let angle = sweep * instance as f64 / if circle { 4.0 } else { 3.0 };
                    let (sin, cos) = libm::sincos(angle);
                    for (id, original) in defining_points(&outcome, *id).into_iter().zip(source) {
                        close(
                            point(&outcome, id),
                            [
                                cos * original[0] - sin * original[1],
                                sin * original[0] + cos * original[1],
                            ],
                        );
                    }
                }
            }
        }
    }
}
