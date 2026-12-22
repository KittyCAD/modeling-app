use super::*;

pub(super) fn restore_preview_ids(
    scene: &mut SceneGraphDelta,
    baseline: &SceneGraph,
    old_to_new: &BTreeMap<ObjectId, ObjectId>,
) -> Result<(), KclError> {
    let mut rewrite = HashMap::new();
    let mut occupied = HashSet::new();
    for (&old, &new) in old_to_new {
        if old.0 >= baseline.objects.len() || new.0 >= scene.new_graph.objects.len() {
            return Err(KclError::refactor(
                "Pattern preview contains an invalid object mapping".to_owned(),
            ));
        }
        if rewrite.insert(new, old).is_some_and(|previous| previous != old) {
            return Err(KclError::refactor(
                "Pattern preview contains conflicting object mappings".to_owned(),
            ));
        }
        occupied.insert(old);
    }
    let mut next_id = baseline.objects.len();
    for object in &scene.new_graph.objects {
        if rewrite.contains_key(&object.id) {
            continue;
        }
        let stable = baseline.objects.get(object.id.0).is_some_and(|previous| {
            !occupied.contains(&object.id)
                && has_no_path(&previous.source)
                && has_no_path(&object.source)
                && previous.artifact_id == object.artifact_id
                && same_kind(&previous.kind, &object.kind)
        });
        let id = if stable {
            object.id
        } else {
            let id = ObjectId(next_id);
            next_id += 1;
            id
        };
        occupied.insert(id);
        rewrite.insert(object.id, id);
    }

    let mut objects = (0..next_id)
        .map(|index| {
            let mut object = Object::placeholder(ObjectId(index), SourceRange::default(), None);
            if let Some(previous) = baseline.objects.get(index) {
                object.source = previous.source.clone();
            }
            object
        })
        .collect::<Vec<_>>();
    for mut object in scene.new_graph.objects.clone() {
        object.id = remap(object.id, &rewrite)?;
        rewrite_kind(&mut object.kind, &rewrite)?;
        if let Some(previous) = baseline.objects.get(object.id.0) {
            object.source = previous.source.clone();
        }
        let index = object.id.0;
        objects[index] = object;
    }
    let new_objects = scene
        .new_objects
        .iter()
        .map(|id| remap(*id, &rewrite))
        .collect::<Result<Vec<_>, _>>()?;
    let sketch_mode = scene.new_graph.sketch_mode.map(|id| remap(id, &rewrite)).transpose()?;
    scene.new_graph.objects = objects;
    scene.new_graph.sketch_mode = sketch_mode;
    scene.new_objects = new_objects;
    scene.invalidates_ids = false;
    Ok(())
}

fn has_no_path(source: &SourceRef) -> bool {
    match source {
        SourceRef::Simple { node_path, .. } => node_path.is_none(),
        SourceRef::BackTrace { ranges } => ranges.iter().all(|(_, path)| path.is_none()),
    }
}

fn same_kind(a: &ObjectKind, b: &ObjectKind) -> bool {
    match (a, b) {
        (ObjectKind::Plane(a), ObjectKind::Plane(b)) => a == b,
        (ObjectKind::Segment { segment: a }, ObjectKind::Segment { segment: b }) => {
            std::mem::discriminant(a) == std::mem::discriminant(b)
        }
        (ObjectKind::Constraint { constraint: a }, ObjectKind::Constraint { constraint: b }) => {
            std::mem::discriminant(a) == std::mem::discriminant(b)
        }
        _ => std::mem::discriminant(a) == std::mem::discriminant(b),
    }
}

fn remap(id: ObjectId, rewrite: &HashMap<ObjectId, ObjectId>) -> Result<ObjectId, KclError> {
    rewrite
        .get(&id)
        .copied()
        .ok_or_else(|| KclError::refactor("Pattern preview references a missing object".to_owned()))
}

fn remap_all(ids: &mut [ObjectId], rewrite: &HashMap<ObjectId, ObjectId>) -> Result<(), KclError> {
    for id in ids {
        *id = remap(*id, rewrite)?;
    }
    Ok(())
}

fn rewrite_plane(plane: &mut Plane, rewrite: &HashMap<ObjectId, ObjectId>) -> Result<(), KclError> {
    match plane {
        Plane::Object(id) => *id = remap(*id, rewrite)?,
        Plane::Default(_) | Plane::PrimitiveFace(_) => {}
    }
    Ok(())
}

fn rewrite_kind(kind: &mut ObjectKind, rewrite: &HashMap<ObjectId, ObjectId>) -> Result<(), KclError> {
    match kind {
        ObjectKind::Nil => {}
        ObjectKind::Plane(plane) => rewrite_plane(plane, rewrite)?,
        ObjectKind::Face(face) => face.id = remap(face.id, rewrite)?,
        ObjectKind::Wall(wall) => wall.id = remap(wall.id, rewrite)?,
        ObjectKind::Cap(cap) => cap.id = remap(cap.id, rewrite)?,
        ObjectKind::Sketch(sketch) => {
            sketch.plane = remap(sketch.plane, rewrite)?;
            rewrite_plane(&mut sketch.args.on, rewrite)?;
            remap_all(&mut sketch.segments, rewrite)?;
            remap_all(&mut sketch.constraints, rewrite)?;
        }
        ObjectKind::Segment { segment } => match segment {
            Segment::Point(point) => {
                point.owner = point.owner.map(|id| remap(id, rewrite)).transpose()?;
                remap_all(&mut point.constraints, rewrite)?;
            }
            Segment::Line(line) => {
                line.start = remap(line.start, rewrite)?;
                line.end = remap(line.end, rewrite)?;
                line.owner = line.owner.map(|id| remap(id, rewrite)).transpose()?;
            }
            Segment::Arc(arc) => {
                arc.start = remap(arc.start, rewrite)?;
                arc.end = remap(arc.end, rewrite)?;
                arc.center = remap(arc.center, rewrite)?;
            }
            Segment::Circle(circle) => {
                circle.start = remap(circle.start, rewrite)?;
                circle.center = remap(circle.center, rewrite)?;
            }
            Segment::ControlPointSpline(spline) => remap_all(&mut spline.controls, rewrite)?,
        },
        ObjectKind::Constraint { constraint } => rewrite_constraint(constraint, rewrite)?,
    }
    Ok(())
}

fn rewrite_constraint(constraint: &mut Constraint, rewrite: &HashMap<ObjectId, ObjectId>) -> Result<(), KclError> {
    if let Some(rewritten) = crate::frontend::trim::rewrite_constraint_with_map(constraint, rewrite) {
        *constraint = rewritten;
        return Ok(());
    }
    match constraint {
        Constraint::Angle(angle) => remap_all(&mut angle.lines, rewrite)?,
        Constraint::Fixed(fixed) => {
            for point in &mut fixed.points {
                point.point = remap(point.point, rewrite)?;
            }
        }
        Constraint::LinesEqualLength(equal) => remap_all(&mut equal.lines, rewrite)?,
        Constraint::Mirror(mirror) => {
            mirror.axis = remap(mirror.axis, rewrite)?;
            for pair in &mut mirror.input {
                remap_all(pair, rewrite)?;
            }
        }
        Constraint::Pattern(pattern) => {
            pattern.guide = remap(pattern.guide, rewrite)?;
            for row in &mut pattern.input {
                remap_all(row, rewrite)?;
            }
        }
        Constraint::PatternMate(mate) => {
            mate.guide = remap(mate.guide, rewrite)?;
            remap_all(&mut mate.input, rewrite)?;
        }
        Constraint::Coincident(_)
        | Constraint::Distance(_)
        | Constraint::Diameter(_)
        | Constraint::EqualRadius(_)
        | Constraint::HorizontalDistance(_)
        | Constraint::VerticalDistance(_)
        | Constraint::Horizontal(_)
        | Constraint::Midpoint(_)
        | Constraint::Parallel(_)
        | Constraint::Perpendicular(_)
        | Constraint::Radius(_)
        | Constraint::Symmetric(_)
        | Constraint::Tangent(_)
        | Constraint::Vertical(_) => {
            return Err(KclError::refactor(
                "Could not remap a pattern preview constraint".to_owned(),
            ));
        }
    }
    Ok(())
}
