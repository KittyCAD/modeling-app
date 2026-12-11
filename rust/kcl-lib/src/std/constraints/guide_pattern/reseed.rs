use super::*;

impl GuidePatternCache {
    pub(crate) fn requires_prepass(&self) -> bool {
        self.guides
            .values()
            .any(|guide| matches!(guide.kind, GuideKind::Arc { .. }))
    }

    pub(crate) fn reseed(&self, values: &[f64], guesses: &mut [(u32, f64)]) -> bool {
        let Some(values) = self.reseeded(values) else {
            return false;
        };
        for (id, guess) in guesses {
            let Some(value) = values.get(*id as usize) else {
                return false;
            };
            *guess = *value;
        }
        true
    }

    fn reseeded(&self, values: &[f64]) -> Option<Vec<f64>> {
        if values.iter().any(|value| !value.is_finite()) {
            return None;
        }
        let mut values = values.to_vec();
        for ((_, divisions), support) in &self.guides {
            if *divisions == 0 {
                return None;
            }
            let start = point(&values, support.start)?;
            match &support.mapping {
                GuideMapping::Line { anchors } => {
                    let end = point(&values, *anchors.last()?)?;
                    for (index, anchor) in anchors.iter().enumerate().skip(1).take(anchors.len().saturating_sub(2)) {
                        let fraction = index as f64 / f64::from(*divisions);
                        set(
                            &mut values,
                            *anchor,
                            [
                                start[0] + fraction * (end[0] - start[0]),
                                start[1] + fraction * (end[1] - start[1]),
                            ],
                        )?;
                    }
                }
                GuideMapping::Curve {
                    center,
                    anchors,
                    stride,
                    ..
                } => {
                    let center = point(&values, *center)?;
                    let radius = libm::hypot(start[0] - center[0], start[1] - center[1]);
                    if radius <= 0.0 {
                        return None;
                    }
                    let phase = libm::atan2(start[1] - center[1], start[0] - center[0]);
                    let sweep = match support.kind {
                        GuideKind::Circle => std::f64::consts::TAU,
                        GuideKind::Arc { direction } => {
                            let end = point(&values, *anchors.last()?)?;
                            let end_phase = libm::atan2(end[1] - center[1], end[0] - center[0]);
                            if direction.is_ccw() {
                                (end_phase - phase).rem_euclid(std::f64::consts::TAU)
                            } else {
                                -(phase - end_phase).rem_euclid(std::f64::consts::TAU)
                            }
                        }
                        GuideKind::Line => return None,
                    };
                    if sweep.abs() <= 0.0 {
                        return None;
                    }
                    let hidden = if matches!(support.kind, GuideKind::Circle) {
                        anchors.len().saturating_sub(1)
                    } else {
                        anchors.len().saturating_sub(2)
                    };
                    for (index, anchor) in anchors.iter().enumerate().skip(1).take(hidden) {
                        let angle = phase + sweep * index as f64 / (f64::from(*divisions) * *stride as f64);
                        set(
                            &mut values,
                            *anchor,
                            [
                                center[0] + radius * libm::cos(angle),
                                center[1] + radius * libm::sin(angle),
                            ],
                        )?;
                    }
                }
            }
        }
        for seed in &self.auxiliaries {
            match *seed {
                AuxiliarySeed::UnitRay {
                    point: target,
                    center,
                    ray,
                } => {
                    let center = point(&values, center)?;
                    let ray = point(&values, ray)?;
                    let length = libm::hypot(ray[0] - center[0], ray[1] - center[1]);
                    if length <= 0.0 {
                        return None;
                    }
                    set(
                        &mut values,
                        target,
                        [
                            center[0] + (ray[0] - center[0]) / length,
                            center[1] + (ray[1] - center[1]) / length,
                        ],
                    )?;
                }
                AuxiliarySeed::Offset {
                    point: target,
                    center,
                    offset,
                } => {
                    let center = point(&values, center)?;
                    set(&mut values, target, [center[0] + offset[0], center[1] + offset[1]])?;
                }
                AuxiliarySeed::ReflectX {
                    point: target,
                    center,
                    source,
                } => {
                    let center = point(&values, center)?;
                    let source = point(&values, source)?;
                    set(&mut values, target, [source[0], 2.0 * center[1] - source[1]])?;
                }
            }
        }
        for seed in &self.mates {
            let support = self.guides.get(&seed.key)?;
            let start = point(&values, support.start)?;
            let source = point(&values, seed.source)?;
            let mate = match &support.mapping {
                GuideMapping::Line { anchors } => {
                    let anchor = point(&values, *anchors.get(seed.index as usize)?)?;
                    if let Some(middle) = seed.middle {
                        set(
                            &mut values,
                            middle,
                            [(source[0] + anchor[0]) / 2.0, (source[1] + anchor[1]) / 2.0],
                        )?;
                    }
                    [source[0] + anchor[0] - start[0], source[1] + anchor[1] - start[1]]
                }
                GuideMapping::Curve {
                    center,
                    anchors,
                    stride,
                    axes,
                } => {
                    if let Some(reflected) = seed.middle {
                        let base = axes.first()?;
                        let position =
                            reflect_point_across_line(source, point(&values, base.p0)?, point(&values, base.p1)?);
                        set(&mut values, reflected, position)?;
                    }
                    let center = point(&values, *center)?;
                    let anchor = point(&values, *anchors.get(seed.index as usize * *stride)?)?;
                    let from = libm::atan2(start[1] - center[1], start[0] - center[0]);
                    let to = libm::atan2(anchor[1] - center[1], anchor[0] - center[0]);
                    let (sin, cos) = libm::sincos(to - from);
                    let delta = [source[0] - center[0], source[1] - center[1]];
                    [
                        center[0] + cos * delta[0] - sin * delta[1],
                        center[1] + sin * delta[0] + cos * delta[1],
                    ]
                }
            };
            set(&mut values, seed.mate, mate)?;
        }
        values.iter().all(|value| value.is_finite()).then_some(values)
    }
}

fn point(values: &[f64], point: DatumPoint) -> Option<[f64; 2]> {
    Some([*values.get(point.x_id as usize)?, *values.get(point.y_id as usize)?])
}

fn set(values: &mut [f64], point: DatumPoint, position: [f64; 2]) -> Option<()> {
    *values.get_mut(point.x_id as usize)? = position[0];
    *values.get_mut(point.y_id as usize)? = position[1];
    Some(())
}
