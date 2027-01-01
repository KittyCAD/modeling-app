use std::time::Duration;

use serde::Serialize;

use crate::geometry::Expected;
use crate::geometry::Measurements;
use crate::render::Source;
use crate::render::Stage;

#[derive(Debug, Clone, Serialize)]
pub struct Issue {
    pub property: String,
    pub detail: String,
}

impl Issue {
    pub fn new(property: impl Into<String>, detail: impl Into<String>) -> Self {
        Self {
            property: property.into(),
            detail: detail.into(),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct Attempt {
    pub elapsed: Duration,
    pub api_call_id: Option<String>,
    pub result: Result<Measurements, Issue>,
}

#[derive(Debug, Serialize)]
pub struct Observation {
    pub stage: Stage,
    pub attempts: Vec<Attempt>,
}

#[derive(Debug, Serialize)]
pub struct Failure {
    pub stage: Stage,
    pub issue: Issue,
    pub observations: Vec<Observation>,
}

// (absolute, relative) in mm, mm^2 and mm^3. Bounds come from the B-rep.
// Area and volume come from a tessellation, so allow 0.1% on curved surfaces.
const LENGTH: (f64, f64) = (1e-4, 1e-5);
const AREA: (f64, f64) = (1e-3, 1e-3);
const VOLUME: (f64, f64) = (1e-3, 1e-3);

fn compare(name: &str, actual: f64, expected: f64, (absolute, relative): (f64, f64)) -> Result<(), Issue> {
    let tolerance = libm::fmax(absolute, relative * expected.abs());
    if !actual.is_finite() || !expected.is_finite() || (actual - expected).abs() > tolerance {
        return Err(Issue::new(
            name,
            format!("expected {expected} +/- {tolerance}, got {actual}"),
        ));
    }
    Ok(())
}

fn check(stage: Stage, actual: Measurements, expected: &Expected, previous: Option<Measurements>) -> Result<(), Issue> {
    for (name, value) in [
        ("volume", actual.volume),
        ("surface area", actual.surface_area),
        ("width", actual.dimensions[0]),
        ("depth", actual.dimensions[1]),
        ("height", actual.dimensions[2]),
    ] {
        if !value.is_finite() || value <= 0.0 {
            return Err(Issue::new(format!("positive {name}"), format!("got {value}")));
        }
    }
    if !actual.center.iter().all(|v| v.is_finite()) {
        return Err(Issue::new("finite center", format!("{:?}", actual.center)));
    }
    let reference = match stage {
        Stage::Plain => expected.plain,
        Stage::Mutated => {
            let removed = previous.unwrap().volume - actual.volume;
            if removed <= 0.0 {
                return Err(Issue::new("strict volume decrease", format!("removed {removed}")));
            }
            // A small quarter-round tessellated with eight chords removes
            // 2.35% more material than the analytic cut. Keep planar cuts tight.
            let tolerance = if expected.curved_cut { (1e-3, 0.025) } else { VOLUME };
            return compare("removed volume", removed, expected.removed_volume.unwrap(), tolerance);
        }
        Stage::Varied => previous.unwrap(),
    };
    compare("volume", actual.volume, reference.volume, VOLUME)?;
    compare("surface area", actual.surface_area, reference.surface_area, AREA)?;
    for (i, axis) in ["x", "y", "z"].iter().enumerate() {
        compare(&format!("center {axis}"), actual.center[i], reference.center[i], LENGTH)?;
        compare(
            &format!("dimension {axis}"),
            actual.dimensions[i],
            reference.dimensions[i],
            LENGTH,
        )?;
    }
    Ok(())
}

// Setup errors abort the run. Only property failures participate in shrinking.
pub fn evaluate(
    sources: &[Source],
    expected: &Expected,
    mut execute: impl FnMut(&Source) -> Result<Vec<Attempt>, String>,
) -> Result<Result<Vec<Observation>, Failure>, String> {
    let mut observations = Vec::new();
    let mut previous = None;
    for source in sources {
        let stage = source.stage;
        let attempts = execute(source)?;
        let result = attempts.last().unwrap().result.clone();
        observations.push(Observation { stage, attempts });
        match result.and_then(|m| check(stage, m, expected, previous).map(|()| m)) {
            Ok(m) => previous = Some(m),
            Err(issue) => {
                return Ok(Err(Failure {
                    stage,
                    issue,
                    observations,
                }));
            }
        }
    }
    Ok(Ok(observations))
}

#[test]
fn checks_every_coordinate_and_rejects_invalid_measurements() {
    let plain = Measurements {
        volume: 10.0,
        surface_area: 20.0,
        center: [0.0; 3],
        dimensions: [1.0; 3],
    };
    let expected = Expected {
        plain,
        removed_volume: Some(1.0),
        curved_cut: false,
    };
    for i in 0..3 {
        let mut m = plain;
        m.center[i] = 1.0;
        assert!(check(Stage::Varied, m, &expected, Some(plain)).is_err());
        m = plain;
        m.dimensions[i] = 2.0;
        assert!(check(Stage::Plain, m, &expected, None).is_err());
    }
    for value in [f64::NAN, f64::INFINITY, -1.0, 0.0] {
        let bad = Measurements {
            surface_area: value,
            ..plain
        };
        assert!(check(Stage::Mutated, bad, &expected, Some(plain)).is_err());
    }
    assert!(check(Stage::Mutated, plain, &expected, Some(plain)).is_err());
}
