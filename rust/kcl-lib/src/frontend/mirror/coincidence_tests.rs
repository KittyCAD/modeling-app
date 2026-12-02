use super::*;

const POLYGON: &str = r#"@settings(kclVersion = 3.0)
profile = sketch(on = XZ) {
  line1 = line(start = [var 0mm, var 0mm], end = [var 10mm, var 0mm])
  line2 = line(start = [var 10mm, var 0mm], end = [var 10mm, var 10mm])
  line3 = line(start = [var 10mm, var 10mm], end = [var 0mm, var 10mm])
  axis4 = line(start = [0mm, 0mm], end = [0mm, 10mm], construction = true)
  coincident([line1.end, line2.start])
  coincident([line2.end, line3.start])
  coincident([line1.start, axis4.start])
  coincident([line3.end, axis4.end])
}
"#;

struct PolygonFixture {
    frontend: FrontendState,
    ctx: ExecutorContext,
    sketch: ObjectId,
    mates: Vec<String>,
}

fn variable_name(frontend: &FrontendState, object: &Object) -> Option<String> {
    let SourceRef::Simple { range, .. } = object.source else {
        return None;
    };
    let source = &frontend.program.original_file_contents;
    let offset = range.start();
    let prefix = source.get(..offset)?;
    let line_start = prefix.rfind('\n').map_or(0, |index| index + 1);
    let line_end = source
        .get(offset..)?
        .find('\n')
        .map_or(source.len(), |index| offset + index);
    source
        .get(line_start..line_end)?
        .split_once('=')
        .map(|(name, _)| name.trim().to_owned())
}

fn named_id(frontend: &FrontendState, name: &str) -> Option<ObjectId> {
    frontend.scene_graph.objects.iter().find_map(|object| {
        let ObjectKind::Segment { segment } = &object.kind else {
            return None;
        };
        let owned = match segment {
            Segment::Point(point) => point.owner.is_some(),
            Segment::Line(line) => line.owner.is_some(),
            _ => false,
        };
        (!owned && variable_name(frontend, object).as_deref() == Some(name)).then_some(object.id)
    })
}

fn line_points(frontend: &FrontendState, name: &str) -> [ObjectId; 2] {
    let id = named_id(frontend, name).unwrap_or_else(|| panic!("missing line {name}"));
    let Segment::Line(line) = frontend.mirror_segment(id).unwrap() else {
        panic!("expected line {name}");
    };
    [line.start, line.end]
}

fn coincident_points(frontend: &FrontendState, constraint: &Coincident) -> Option<Vec<Option<ObjectId>>> {
    constraint
        .segments
        .iter()
        .map(|segment| match segment {
            ConstraintSegment::Origin(_) => Some(None),
            ConstraintSegment::Segment(id) if matches!(frontend.mirror_segment(*id), Ok(Segment::Point(_))) => {
                Some(Some(*id))
            }
            _ => None,
        })
        .collect()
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
            let Some(points) = coincident_points(frontend, coincident) else {
                continue;
            };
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
        "missing explicit coincidence path between {a:?} and {b:?}"
    );
    let a = frontend.mirror_point_position(a).unwrap();
    let b = frontend.mirror_point_position(b).unwrap();
    assert!(
        (a[0] - b[0]).abs() < 1e-6 && (a[1] - b[1]).abs() < 1e-6,
        "joint opened: {a:?} versus {b:?}"
    );
}

fn group(frontend: &FrontendState) -> (ObjectId, kcl_api::Mirror) {
    frontend
        .scene_graph
        .objects
        .iter()
        .rev()
        .find_map(|object| match &object.kind {
            ObjectKind::Constraint {
                constraint: Constraint::Mirror(mirror),
            } => Some((object.id, mirror.clone())),
            _ => None,
        })
        .expect("missing mirror group")
}

impl PolygonFixture {
    async fn new(source: &str) -> Self {
        let ctx = ExecutorContext::new_mock(None).await;
        let program = Program::parse_no_errs(source).unwrap();
        let outcome = ctx.run_mock(&program, &MockConfig::default()).await.unwrap();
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
        let elements = ["line1", "line2", "line3"]
            .into_iter()
            .map(|name| named_id(&frontend, name).unwrap())
            .collect();
        let axis = named_id(&frontend, "axis4").unwrap();
        frontend
            .mirror_segments(&ctx, Version(0), sketch, elements, axis)
            .await
            .unwrap();
        let (_, mirror) = group(&frontend);
        let mates = mirror
            .input
            .iter()
            .map(|pair| variable_name(&frontend, &frontend.scene_graph.objects[pair[1].0]).unwrap())
            .collect();
        Self {
            frontend,
            ctx,
            sketch,
            mates,
        }
    }

    async fn delete(&mut self, name: &str) {
        let id = named_id(&self.frontend, name).unwrap();
        self.frontend
            .delete_objects(&self.ctx, Version(0), self.sketch, vec![], vec![id])
            .await
            .unwrap();
    }

    async fn break_group(&mut self) {
        let (id, _) = group(&self.frontend);
        self.frontend
            .delete_objects(&self.ctx, Version(0), self.sketch, vec![id], vec![])
            .await
            .unwrap();
    }

    fn assert_surviving_chain(&self, names: &[String]) {
        for pair in names.windows(2) {
            if named_id(&self.frontend, &pair[0]).is_some() && named_id(&self.frontend, &pair[1]).is_some() {
                assert_joint(
                    &self.frontend,
                    line_points(&self.frontend, &pair[0])[1],
                    line_points(&self.frontend, &pair[1])[0],
                );
            }
        }
        let axis = line_points(&self.frontend, "axis4");
        if named_id(&self.frontend, &names[0]).is_some() {
            assert_joint(&self.frontend, line_points(&self.frontend, &names[0])[0], axis[0]);
        }
        if named_id(&self.frontend, &names[2]).is_some() {
            assert_joint(&self.frontend, line_points(&self.frontend, &names[2])[1], axis[1]);
        }
    }

    async fn drag(&mut self, name: &str, endpoint: usize) {
        let id = line_points(&self.frontend, name)[endpoint];
        let before = self.frontend.mirror_point_position(id).unwrap();
        let target = [before[0] - 2.0, before[1] + 1.5];
        let number = |value| {
            Expr::Var(Number {
                value,
                units: NumericSuffix::Mm,
            })
        };
        self.frontend
            .edit_segments(
                &self.ctx,
                Version(0),
                self.sketch,
                vec![ExistingSegmentCtor {
                    id,
                    ctor: SegmentCtor::Point(PointCtor {
                        position: Point2d {
                            x: number(target[0]),
                            y: number(target[1]),
                        },
                    }),
                }],
            )
            .await
            .unwrap();
        self.frontend
            .execute_mock(&self.ctx, Version(0), self.sketch)
            .await
            .unwrap();
        let actual = self
            .frontend
            .mirror_point_position(line_points(&self.frontend, name)[endpoint])
            .unwrap();
        assert!(
            (actual[0] - target[0]).abs() < 1e-6 && (actual[1] - target[1]).abs() < 1e-6,
            "drag did not reach {target:?}: {actual:?}"
        );
        for object in &self.frontend.scene_graph.objects {
            if let ObjectKind::Segment {
                segment: Segment::Point(point),
            } = &object.kind
            {
                assert_ne!(point.freedom, Freedom::Conflict, "drag created a constraint conflict");
            }
        }
    }
}

#[tokio::test]
async fn deleting_first_or_middle_source_keeps_orphan_mate_joints_during_drag() {
    for (deleted, mate_index, endpoint) in [("line1", 0, 1), ("line2", 1, 0)] {
        let mut fixture = PolygonFixture::new(POLYGON).await;
        fixture.delete(deleted).await;
        fixture.assert_surviving_chain(&fixture.mates);
        let dragged = fixture.mates[mate_index].clone();
        fixture.drag(&dragged, endpoint).await;
        fixture.assert_surviving_chain(&fixture.mates);
        fixture.ctx.close().await;
    }
}

#[tokio::test]
async fn deleting_first_or_middle_mate_preserves_source_and_remaining_mate_joints() {
    let originals = ["line1", "line2", "line3"].map(str::to_owned);
    for deleted in 0..2 {
        let mut fixture = PolygonFixture::new(POLYGON).await;
        let mate = fixture.mates[deleted].clone();
        fixture.delete(&mate).await;
        fixture.assert_surviving_chain(&originals);
        fixture.assert_surviving_chain(&fixture.mates);
        fixture.drag("line2", 0).await;
        fixture.assert_surviving_chain(&originals);
        fixture.assert_surviving_chain(&fixture.mates);
        fixture.ctx.close().await;
    }
}

#[tokio::test]
async fn explicit_break_keeps_mate_joints_after_later_source_deletion() {
    for (deleted, mate_index, endpoint) in [("line1", 0, 1), ("line2", 1, 0)] {
        let mut fixture = PolygonFixture::new(POLYGON).await;
        fixture.break_group().await;
        fixture.assert_surviving_chain(&fixture.mates);
        fixture.delete(deleted).await;
        fixture.assert_surviving_chain(&fixture.mates);
        let dragged = fixture.mates[mate_index].clone();
        fixture.drag(&dragged, endpoint).await;
        fixture.assert_surviving_chain(&fixture.mates);
        fixture.ctx.close().await;
    }
}

#[tokio::test]
async fn transitive_joint_through_unmirrored_point_is_preserved() {
    let source = POLYGON.replace("  coincident([line1.end, line2.start])", "  junction = point(at = [var 10mm, var 0mm])\n  coincident([line1.end, junction])\n  coincident([junction, line2.start])");
    let mut fixture = PolygonFixture::new(&source).await;
    fixture.delete("line1").await;
    fixture.assert_surviving_chain(&fixture.mates);
    assert!(named_id(&fixture.frontend, "junction").is_some());
    let dragged = fixture.mates[0].clone();
    fixture.drag(&dragged, 1).await;
    fixture.assert_surviving_chain(&fixture.mates);
    fixture.ctx.close().await;
}

#[tokio::test]
async fn touching_without_coincidence_does_not_create_a_joint() {
    let source = POLYGON.replace("  coincident([line1.end, line2.start])\n", "");
    let mut fixture = PolygonFixture::new(&source).await;
    fixture.delete("line1").await;
    let a = line_points(&fixture.frontend, &fixture.mates[0])[1];
    let b = line_points(&fixture.frontend, &fixture.mates[1])[0];
    assert!(!coincident_connected(&fixture.frontend, a, b));
    let dragged = fixture.mates[0].clone();
    fixture.drag(&dragged, 1).await;
    let a = fixture
        .frontend
        .mirror_point_position(line_points(&fixture.frontend, &fixture.mates[0])[1])
        .unwrap();
    let b = fixture
        .frontend
        .mirror_point_position(line_points(&fixture.frontend, &fixture.mates[1])[0])
        .unwrap();
    assert!((a[0] - b[0]).abs() > 1e-3 || (a[1] - b[1]).abs() > 1e-3);
    fixture.ctx.close().await;
}

#[tokio::test]
async fn explicitly_deleted_source_joint_is_not_recreated_on_mates() {
    let mut fixture = PolygonFixture::new(POLYGON).await;
    let a = line_points(&fixture.frontend, "line1")[1];
    let b = line_points(&fixture.frontend, "line2")[0];
    let joint = fixture
        .frontend
        .scene_graph
        .objects
        .iter()
        .find_map(|object| match &object.kind {
            ObjectKind::Constraint {
                constraint: Constraint::Coincident(constraint),
            } if constraint.segments.contains(&ConstraintSegment::from(a))
                && constraint.segments.contains(&ConstraintSegment::from(b)) =>
            {
                Some(object.id)
            }
            _ => None,
        })
        .unwrap();
    let (mirror, _) = group(&fixture.frontend);
    fixture
        .frontend
        .delete_objects(&fixture.ctx, Version(0), fixture.sketch, vec![joint, mirror], vec![])
        .await
        .unwrap();
    assert!(!coincident_connected(
        &fixture.frontend,
        line_points(&fixture.frontend, &fixture.mates[0])[1],
        line_points(&fixture.frontend, &fixture.mates[1])[0]
    ));
    fixture.ctx.close().await;
}

#[tokio::test]
async fn existing_mate_joint_is_not_duplicated_during_break() {
    let mut fixture = PolygonFixture::new(POLYGON).await;
    let a = line_points(&fixture.frontend, &fixture.mates[0])[1];
    let b = line_points(&fixture.frontend, &fixture.mates[1])[0];
    fixture
        .frontend
        .add_constraint(
            &fixture.ctx,
            Version(0),
            fixture.sketch,
            Constraint::Coincident(Coincident {
                segments: vec![a.into(), b.into()],
            }),
        )
        .await
        .unwrap();
    fixture.delete("line1").await;
    let a = line_points(&fixture.frontend, &fixture.mates[0])[1];
    let b = line_points(&fixture.frontend, &fixture.mates[1])[0];
    let count = fixture
        .frontend
        .scene_graph
        .objects
        .iter()
        .filter(|object| match &object.kind {
            ObjectKind::Constraint {
                constraint: Constraint::Coincident(constraint),
            } => constraint.segments.contains(&a.into()) && constraint.segments.contains(&b.into()),
            _ => false,
        })
        .count();
    assert_eq!(count, 1);
    fixture.assert_surviving_chain(&fixture.mates);
    fixture.ctx.close().await;
}

#[tokio::test]
async fn second_generation_mirror_break_preserves_implied_source_joints() {
    let mut fixture = PolygonFixture::new(POLYGON).await;
    let selected = fixture
        .mates
        .iter()
        .map(|name| named_id(&fixture.frontend, name).unwrap())
        .collect();
    let axis = named_id(&fixture.frontend, "axis4").unwrap();
    fixture
        .frontend
        .mirror_segments(&fixture.ctx, Version(0), fixture.sketch, selected, axis)
        .await
        .unwrap();
    let (_, mirror) = group(&fixture.frontend);
    let second_mates = mirror
        .input
        .iter()
        .map(|pair| variable_name(&fixture.frontend, &fixture.frontend.scene_graph.objects[pair[1].0]).unwrap())
        .collect::<Vec<_>>();
    fixture.break_group().await;
    fixture.assert_surviving_chain(&second_mates);
    fixture.ctx.close().await;
}

async fn delete_spline_without_leaving_mirror_references(source: &str, spline_name: &str) {
    let ctx = ExecutorContext::new_mock(None).await;
    let program = Program::parse_no_errs(source).unwrap();
    let outcome = ctx.run_mock(&program, &MockConfig::default()).await.unwrap();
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
    assert!(frontend.scene_graph.objects.iter().any(|object| matches!(
        object.kind,
        ObjectKind::Constraint {
            constraint: Constraint::Mirror(_)
        }
    )));
    let spline = named_id(&frontend, spline_name).unwrap();
    let (source, _) = frontend
        .delete_objects(&ctx, Version(0), sketch, vec![], vec![spline])
        .await
        .unwrap();
    assert!(
        !source.text.contains(spline_name),
        "dangling spline reference: {}",
        source.text
    );
    assert!(!frontend.scene_graph.objects.iter().any(|object| matches!(
        object.kind,
        ObjectKind::Constraint {
            constraint: Constraint::Mirror(_) | Constraint::Symmetric(_)
        }
    )));
    assert!(named_id(&frontend, "mate").is_some());
    let saved = Program::parse_no_errs(&source.text).unwrap();
    ctx.run_mock(
        &saved,
        &MockConfig {
            use_prev_memory: false,
            ..Default::default()
        },
    )
    .await
    .unwrap();
    ctx.close().await;
}

#[tokio::test]
async fn deleting_spline_that_owns_mirror_axis_removes_axis_relationships() {
    delete_spline_without_leaving_mirror_references(
        r#"@settings(kclVersion = 3.0, experimentalFeatures = allow)
profile = sketch(on = XZ) {
  axisSpline = controlPointSpline(points = [[0mm, 0mm], [0mm, 10mm], [5mm, 15mm]])
  original = line(start = [var 2mm, var 2mm], end = [var 4mm, var 5mm])
  mate = line(start = [var -2mm, var 2mm], end = [var -4mm, var 5mm])
  mirror([[original, mate]], axis = axisSpline.edges[0])
}
"#,
        "axisSpline",
    )
    .await;
}

#[tokio::test]
async fn deleting_spline_that_owns_mirrored_edge_keeps_the_mate_without_dangling_references() {
    delete_spline_without_leaving_mirror_references(
        r#"@settings(kclVersion = 3.0, experimentalFeatures = allow)
profile = sketch(on = XZ) {
  originalSpline = controlPointSpline(points = [[var 2mm, var 1mm], [var 5mm, var 3mm], [var 6mm, var 7mm]])
  axis = line(start = [0mm, 0mm], end = [0mm, 10mm], construction = true)
  mate = line(start = [var -2mm, var 1mm], end = [var -5mm, var 3mm])
  mirror([[originalSpline.edges[0], mate]], axis = axis)
}
"#,
        "originalSpline",
    )
    .await;
}
