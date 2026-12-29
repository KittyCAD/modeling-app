use super::*;
use crate::execution::fn_call::Arg;

pub(super) fn segment_array(value: Vec<KclValue>) -> KclValue {
    KclValue::HomArray {
        value,
        ty: RuntimeType::segment(),
    }
}

pub(super) fn positions(
    support: &GuideSupport,
    index: u32,
    source: &[[f64; 2]],
    lowerer: &Lowerer,
    exec_state: &mut ExecState,
) -> Result<Vec<[f64; 2]>, KclError> {
    let start = lowerer.initial(support.start, exec_state)?;
    match &support.mapping {
        GuideMapping::Line { anchors } => {
            let anchor = lowerer.initial(anchors[index as usize], exec_state)?;
            Ok(source
                .iter()
                .map(|point| [point[0] + anchor[0] - start[0], point[1] + anchor[1] - start[1]])
                .collect())
        }
        GuideMapping::Curve {
            center,
            anchors,
            stride,
            ..
        } => {
            let center = lowerer.initial(*center, exec_state)?;
            let anchor = lowerer.initial(anchors[index as usize * *stride], exec_state)?;
            let angle = libm::atan2(anchor[1] - center[1], anchor[0] - center[0])
                - libm::atan2(start[1] - center[1], start[0] - center[0]);
            let (sin, cos) = libm::sincos(angle);
            Ok(source
                .iter()
                .map(|point| {
                    let delta = [point[0] - center[0], point[1] - center[1]];
                    [
                        center[0] + cos * delta[0] - sin * delta[1],
                        center[1] + sin * delta[0] + cos * delta[1],
                    ]
                })
                .collect())
        }
    }
}

pub(super) async fn instantiate(
    source: &UnsolvedSegment,
    positions: Vec<[f64; 2]>,
    exec_state: &mut ExecState,
    args: &Args,
) -> Result<KclValue, KclError> {
    let coordinate_type: RuntimeType = solver_numeric_type(exec_state).into();
    let positions = positions
        .into_iter()
        .map(|position| {
            let ids = create_hidden_point(exec_state, position, args.source_range)?;
            let sketch = exec_state
                .sketch_block_mut()
                .ok_or_else(|| error(args.source_range, "Patterns require a sketch block"))?;
            let value = ids
                .into_iter()
                .map(|id| {
                    sketch
                        .sketch_vars
                        .get(id.0)
                        .cloned()
                        .ok_or_else(|| error(args.source_range, "Generated coordinate has no sketch variable"))
                })
                .collect::<Result<Vec<_>, _>>()?;
            Ok(KclValue::HomArray {
                value,
                ty: coordinate_type.clone(),
            })
        })
        .collect::<Result<Vec<_>, KclError>>()?;
    let point = |index: usize| {
        positions
            .get(index)
            .cloned()
            .ok_or_else(|| error(args.source_range, "Generated element has missing defining points"))
    };
    let (name, mut values, construction) = match &source.kind {
        UnsolvedSegmentKind::Point { .. } => ("point", vec![("at", point(0)?)], None),
        UnsolvedSegmentKind::Line { construction, .. } => (
            "line",
            vec![("start", point(0)?), ("end", point(1)?)],
            Some(*construction),
        ),
        UnsolvedSegmentKind::Arc {
            direction,
            construction,
            ..
        } => (
            "arc",
            vec![
                ("start", point(0)?),
                ("end", point(1)?),
                ("center", point(2)?),
                (
                    "direction",
                    KclValue::String {
                        value: if direction.is_ccw() { "ccw" } else { "cw" }.to_owned(),
                        meta: vec![],
                    },
                ),
            ],
            Some(*construction),
        ),
        UnsolvedSegmentKind::Circle { construction, .. } => (
            "circle",
            vec![("start", point(0)?), ("center", point(1)?)],
            Some(*construction),
        ),
        UnsolvedSegmentKind::ControlPointSpline { construction, .. } => (
            "controlPointSpline",
            vec![(
                "points",
                KclValue::HomArray {
                    value: positions.clone(),
                    ty: RuntimeType::point2d(),
                },
            )],
            Some(*construction),
        ),
    };
    if let Some(construction) = construction {
        values.push((
            "construction",
            KclValue::Bool {
                value: construction,
                meta: vec![],
            },
        ));
    }
    // Generated geometry belongs to the pattern call; it has no editable constructor node.
    let mut constructor = Args::new_no_args(args.source_range, None, args.ctx.clone(), Some(name.to_owned()));
    constructor.labeled.extend(
        values
            .into_iter()
            .map(|(name, value)| (name.to_owned(), Arg::new(value, args.source_range))),
    );
    match &source.kind {
        UnsolvedSegmentKind::Point { .. } => super::super::point(exec_state, constructor).await,
        UnsolvedSegmentKind::Line { .. } => super::super::line(exec_state, constructor).await,
        UnsolvedSegmentKind::Arc { .. } => super::super::arc(exec_state, constructor).await,
        UnsolvedSegmentKind::Circle { .. } => super::super::circle(exec_state, constructor).await,
        UnsolvedSegmentKind::ControlPointSpline { .. } => {
            super::super::control_point_spline(exec_state, constructor).await
        }
    }
}
