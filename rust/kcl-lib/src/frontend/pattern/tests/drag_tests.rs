use super::*;

fn point_edit(id: ObjectId, position: [f64; 2]) -> ExistingSegmentCtor {
    ExistingSegmentCtor {
        id,
        ctor: SegmentCtor::Point(PointCtor {
            position: variable_point(position),
        }),
    }
}

fn options(ids: Vec<ObjectId>, commit: bool) -> EditSegmentsOptions {
    EditSegmentsOptions {
        anchor_segment_ids: Some(ids),
        drag_anchors: Vec::new(),
        constraint_label_edits: Vec::new(),
        commit_solved_initial_guesses: commit,
    }
}

fn assert_clean(delta: &SceneGraphDelta) {
    assert!(!delta.invalidates_ids);
    assert!(
        delta.exec_outcome.issues.iter().all(|issue| !issue.severity.is_err()),
        "{:?}",
        delta
            .exec_outcome
            .issues
            .iter()
            .take(5)
            .map(|issue| &issue.message)
            .collect::<Vec<_>>()
    );
    assert!(!delta.new_graph.objects.iter().any(|object| matches!(
        object.kind,
        ObjectKind::Constraint {
            constraint: Constraint::PatternMate(_)
        }
    )));
}

#[tokio::test]
async fn copy_and_original_point_drags_keep_compact_groups_and_hold_free_guides() {
    for (guide, angle, translation) in [
        (
            "line(start = [var 12mm, var 8mm], end = [var 30mm, var 14mm], construction = true)",
            0.0,
            [6.0, 2.0],
        ),
        (
            "arc(start = [var 12mm, var 0mm], end = [var 0mm, var 12mm], center = [var 0mm, var 0mm], construction = true)",
            std::f64::consts::FRAC_PI_6,
            [0.0; 2],
        ),
        (
            "arc(start = [var 12mm, var 0mm], end = [var 0mm, var -12mm], center = [var 0mm, var 0mm], direction = CW, construction = true)",
            -std::f64::consts::FRAC_PI_6,
            [0.0; 2],
        ),
        (
            "circle(start = [var 12mm, var 0mm], center = [var 0mm, var 0mm], construction = true)",
            std::f64::consts::FRAC_PI_2,
            [0.0; 2],
        ),
    ] {
        let (mut frontend, ctx, sketch) = seeded(
            guide,
            "  original = line(start = [var 3mm, var 4mm], end = [var 7mm, var 6mm])",
        )
        .await;
        let source = named_id(&frontend, "original");
        let guide_id = named_id(&frontend, "guide");
        frontend
            .pattern_segments(&ctx, Version(0), sketch, vec![source], guide_id, 4)
            .await
            .unwrap_or_else(fail_exec);
        let (group_id, pattern) = group(&frontend);
        let source_end = mirror_point_ids(source, frontend.mirror_segment(source).unwrap())[1];
        let copy_end = mirror_point_ids(
            pattern.input[0][1],
            frontend.mirror_segment(pattern.input[0][1]).unwrap(),
        )[1];
        let baseline = frontend.scene_graph.clone();
        let baseline_source = frontend.program.original_file_contents.clone();
        let guide_points = mirror_point_ids(guide_id, frontend.mirror_segment(guide_id).unwrap());
        let before = graph_point(&baseline, copy_end);
        let (sin, cos) = libm::sincos(-angle);
        let mut last_target = before;
        for step in 1..=2 {
            last_target = [
                before[0] + f64::from(step) * 1.23456789,
                before[1] - f64::from(step) * 0.87654321,
            ];
            let (source, preview) = frontend
                .edit_segments_with_options(
                    &ctx,
                    Version(0),
                    sketch,
                    vec![point_edit(copy_end, last_target)],
                    options(vec![copy_end], false),
                )
                .await
                .unwrap_or_else(fail_exec);
            assert_clean(&preview);
            assert_eq!(source.text, baseline_source);
            assert_eq!(frontend.program.original_file_contents, baseline_source);
            assert_eq!(frontend.scene_graph, baseline);
            for object in &preview.new_graph.objects {
                assert_eq!(object.source, baseline.objects[object.id.0].source);
            }
            assert_point(graph_point(&preview.new_graph, copy_end), last_target);
            let x = last_target[0] - translation[0];
            let y = last_target[1] - translation[1];
            assert_point(
                graph_point(&preview.new_graph, source_end),
                [cos * x - sin * y, sin * x + cos * y],
            );
            for point in &guide_points {
                assert_point(graph_point(&preview.new_graph, *point), graph_point(&baseline, *point));
            }
            let mut displayed = frontend.clone();
            displayed.scene_graph = preview.new_graph;
            assert_eq!(group(&displayed).0, group_id);
            assert_full_span(&displayed);
        }
        let (source_text, committed) = frontend
            .edit_segments_with_options(
                &ctx,
                Version(0),
                sketch,
                vec![point_edit(copy_end, last_target)],
                options(vec![copy_end], true),
            )
            .await
            .unwrap_or_else(fail_exec);
        assert_clean(&committed);
        assert!(source_text.text.contains(" = pattern("));
        assert_eq!(group(&frontend).0, group_id);
        assert_point(frontend.mirror_point_position(copy_end).unwrap(), last_target);
        assert_full_span(&frontend);
        let target = [5.125, -1.987654321];
        let (_, original_drag) = frontend
            .edit_segments_with_options(
                &ctx,
                Version(0),
                sketch,
                vec![point_edit(source_end, target)],
                options(vec![source_end], true),
            )
            .await
            .unwrap_or_else(fail_exec);
        assert_clean(&original_drag);
        assert_point(frontend.mirror_point_position(source_end).unwrap(), target);
        for point in &guide_points {
            assert_point(
                frontend.mirror_point_position(*point).unwrap(),
                graph_point(&baseline, *point),
            );
        }
        assert_full_span(&frontend);
        let saved = frontend.program.original_file_contents.clone();
        let program = Program::parse(&saved).unwrap().0.unwrap();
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
        assert_full_span(&frontend);
        assert_point(
            frontend
                .mirror_point_position(endpoints(&frontend, "original")[1])
                .unwrap(),
            target,
        );
        ctx.close().await;
    }
}

#[tokio::test]
async fn mixed_copy_point_roles_map_to_their_corresponding_originals() {
    let (mut frontend, ctx, sketch) = seeded(
        "circle(start = [var 12mm, var 0mm], center = [var 0mm, var 0mm], construction = true)",
        MIXED,
    )
    .await;
    let sources = ["original", "curved", "round", "marker", "smooth"].map(|name| named_id(&frontend, name));
    let guide = named_id(&frontend, "guide");
    frontend
        .pattern_segments(&ctx, Version(0), sketch, sources.to_vec(), guide, 4)
        .await
        .unwrap_or_else(fail_exec);
    let (_, pattern) = group(&frontend);
    let baseline = frontend.scene_graph.clone();
    for row in &pattern.input {
        let originals = mirror_point_ids(row[0], frontend.mirror_segment(row[0]).unwrap());
        let copies = mirror_point_ids(row[1], frontend.mirror_segment(row[1]).unwrap());
        for (original, copy) in originals.into_iter().zip(copies) {
            let before = graph_point(&baseline, copy);
            let target = [before[0] + 0.3, before[1] - 0.2];
            let (_, preview) = frontend
                .edit_segments_with_options(
                    &ctx,
                    Version(0),
                    sketch,
                    vec![point_edit(copy, target)],
                    options(vec![copy], false),
                )
                .await
                .unwrap_or_else(fail_exec);
            assert_clean(&preview);
            assert_point(graph_point(&preview.new_graph, copy), target);
            assert_point(graph_point(&preview.new_graph, original), [target[1], -target[0]]);
            assert_eq!(frontend.scene_graph, baseline);
            let mut displayed = frontend.clone();
            displayed.scene_graph = preview.new_graph;
            assert_full_span(&displayed);
        }
    }
    ctx.close().await;
}

#[tokio::test]
async fn copy_joint_drag_preserves_dimensions_and_all_instance_joints() {
    let (mut frontend, ctx, sketch) = seeded(
        "line(start = [var 10mm, var 3mm], end = [var 10mm, var 33mm], construction = true)",
        RIGID_CHAIN,
    )
    .await;
    let sources = ["first", "second"].map(|name| named_id(&frontend, name));
    let guide = named_id(&frontend, "guide");
    frontend
        .pattern_segments(&ctx, Version(0), sketch, sources.to_vec(), guide, 3)
        .await
        .unwrap_or_else(fail_exec);
    let (_, pattern) = group(&frontend);
    let Segment::Line(copy) = frontend.mirror_segment(pattern.input[0][1]).unwrap() else {
        panic!("Expected line")
    };
    let copy_end = copy.end;
    let (_, delta) = frontend
        .edit_segments_with_options(
            &ctx,
            Version(0),
            sketch,
            vec![point_edit(copy_end, [7.5, 16.25])],
            options(vec![copy_end], true),
        )
        .await
        .unwrap_or_else(fail_exec);
    assert_clean(&delta);
    assert_point(frontend.mirror_point_position(copy_end).unwrap(), [7.5, 16.25]);
    for index in 0..3 {
        let Segment::Line(first) = frontend.mirror_segment(pattern.input[0][index]).unwrap() else {
            panic!("Expected line")
        };
        let Segment::Line(second) = frontend.mirror_segment(pattern.input[1][index]).unwrap() else {
            panic!("Expected line")
        };
        assert_point(
            frontend.mirror_point_position(first.end).unwrap(),
            frontend.mirror_point_position(second.start).unwrap(),
        );
        let a = frontend.mirror_point_position(first.start).unwrap();
        let b = frontend.mirror_point_position(first.end).unwrap();
        let c = frontend.mirror_point_position(second.end).unwrap();
        assert_point([b[0] - a[0], b[1] - a[1]], [4.0, 0.0]);
        assert_point([c[0] - b[0], c[1] - b[1]], [2.0, 2.0]);
    }
    assert_joint(
        &frontend,
        endpoints(&frontend, "first")[1],
        endpoints(&frontend, "second")[0],
    );
    assert_full_span(&frontend);
    ctx.close().await;
}

#[tokio::test]
async fn an_owned_endpoint_used_as_a_point_source_drives_copies_without_moving_the_guide() {
    let (mut frontend, ctx, sketch) = seeded(
        "line(start = [var 10mm, var 3mm], end = [var 10mm, var 33mm], construction = true)",
        "  original = line(start = [var 3mm, var 4mm], end = [var 7mm, var 6mm])",
    )
    .await;
    let original = endpoints(&frontend, "original")[1];
    let guide = named_id(&frontend, "guide");
    frontend
        .pattern_segments(&ctx, Version(0), sketch, vec![original], guide, 3)
        .await
        .unwrap_or_else(fail_exec);
    let guide_points = mirror_point_ids(guide, frontend.mirror_segment(guide).unwrap());
    let before = guide_points
        .iter()
        .map(|id| frontend.mirror_point_position(*id).unwrap())
        .collect::<Vec<_>>();
    let (_, delta) = frontend
        .edit_segments_with_options(
            &ctx,
            Version(0),
            sketch,
            vec![point_edit(original, [8.125, 9.25])],
            options(vec![original], true),
        )
        .await
        .unwrap_or_else(fail_exec);
    assert_clean(&delta);
    assert_point(frontend.mirror_point_position(original).unwrap(), [8.125, 9.25]);
    for (id, before) in guide_points.into_iter().zip(before) {
        assert_point(frontend.mirror_point_position(id).unwrap(), before);
    }
    assert_full_span(&frontend);
    ctx.close().await;
}

#[tokio::test]
async fn serialized_predeclared_pattern_joint_previews_preserve_nonempty_source() {
    let (mut frontend, ctx, sketch) = seeded(
        "circle(start = [18mm, 0mm], center = [0mm, 0mm], construction = true)",
        r#"
  // Keep this predeclared pattern and its shared joints through a drag.
  lineGuide = line(start = [-20mm, -55mm], end = [20mm, -55mm], construction = true)
  axis = line(start = [60mm, -35mm], end = [60mm, 35mm], construction = true)
  first = line(start = [var 32mm, var 6mm], end = [var 40mm, var 6mm])
  second = line(start = [var 40mm, var 6mm], end = [var 40mm, var 14mm])
  coincident([first.end, second.start])
  instances = pattern([first, second], guide = guide, count = 5)
"#,
    )
    .await;
    frontend.program = serde_json::from_value::<Program>(serde_json::to_value(&frontend.program).unwrap())
        .unwrap()
        .fill_node_paths();
    assert!(frontend.program.original_file_contents.is_empty());
    let baseline_source = source_from_ast(&frontend.program.ast);
    let baseline = frontend.scene_graph.clone();
    let (group_id, pattern) = group(&frontend);
    let Segment::Line(first) = frontend.mirror_segment(pattern.input[0][1]).unwrap() else {
        panic!("Expected line")
    };
    let first_end = first.end;
    let Segment::Line(second) = frontend.mirror_segment(pattern.input[1][1]).unwrap() else {
        panic!("Expected line")
    };
    let second_start = second.start;
    let edits = vec![
        point_edit(second_start, [9.06, 37.47]),
        point_edit(first_end, [6.65, 39.9]),
    ];
    let anchors = vec![second_start, first_end];
    let (source, preview) = frontend
        .edit_segments_with_options(&ctx, Version(0), sketch, edits.clone(), options(anchors.clone(), false))
        .await
        .unwrap_or_else(fail_exec);
    assert_clean(&preview);
    assert!(!source.text.is_empty());
    assert_eq!(source.text, baseline_source);
    assert!(source.text.contains("// Keep this predeclared pattern"));
    assert_eq!(frontend.scene_graph, baseline);
    assert!(frontend.program.original_file_contents.is_empty());
    for object in &preview.new_graph.objects {
        assert_eq!(object.source, baseline.objects[object.id.0].source);
    }
    let mut displayed = frontend.clone();
    displayed.scene_graph = preview.new_graph;
    assert_eq!(group(&displayed).0, group_id);
    assert_full_span(&displayed);
    for index in 0..5 {
        let a = mirror_point_ids(
            pattern.input[0][index],
            displayed.mirror_segment(pattern.input[0][index]).unwrap(),
        )[1];
        let b = mirror_point_ids(
            pattern.input[1][index],
            displayed.mirror_segment(pattern.input[1][index]).unwrap(),
        )[0];
        assert_point(
            displayed.mirror_point_position(a).unwrap(),
            displayed.mirror_point_position(b).unwrap(),
        );
    }
    let (source, committed) = frontend
        .edit_segments_with_options(&ctx, Version(0), sketch, edits, options(anchors, true))
        .await
        .unwrap_or_else(fail_exec);
    assert_clean(&committed);
    assert!(source.text.contains(" = pattern("));
    assert!(!source.text.is_empty());
    assert_full_span(&frontend);
    ctx.close().await;
}
