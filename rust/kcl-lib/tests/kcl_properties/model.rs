//! All coordinates and lengths are in mm, angles in radians.
use proptest::prelude::*;
use serde::Serialize;

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub enum Unit {
    Mm,
    Cm,
    Inch,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub enum Profile {
    Rectangle { width: f64, depth: f64 },
    Triangle { base: f64, altitude: f64 },
    Sector { radius: f64, angle: f64 },
    Slot { length: f64, radius: f64 },
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub enum Hole {
    Circle { center: [f64; 2], radius: f64 },
    Square { center: [f64; 2], side: f64 },
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub enum Mutation {
    Fillet { radius: f64 },
    Chamfer { leg: f64 },
    // Centered on the origin in XY, extending upwards from z = 0.
    Cube { side: f64 },
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Model {
    pub units: Unit,
    pub profile: Profile,
    pub holes: Vec<Hole>,
    pub height: f64,
    pub mutation: Option<Mutation>,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub enum Variation {
    Appearance { color: [u8; 3], opacity: u8 },
    ChangeUnits { units: Unit },
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct TestCase {
    pub model: Model,
    pub variations: Vec<Variation>,
}

pub fn cases() -> impl Strategy<Value = TestCase> {
    let size = 24u32..=80;
    let profile = prop_oneof![
        3 => (size.clone(), size.clone()).prop_map(|(w,d)| Profile::Rectangle { width: w.into(), depth: d.into() }),
        1 => (size.clone(), size.clone()).prop_map(|(b,h)| Profile::Triangle { base: b.into(), altitude: h.into() }),
        1 => (size.clone(), 90u32..=315).prop_map(|(r,a)| Profile::Sector { radius: r.into(), angle: f64::from(a).to_radians() }),
        1 => (size, 10u32..=30).prop_map(|(l,r)| Profile::Slot { length: l.into(), radius: r.into() }),
    ];
    let holes = prop::collection::vec((any::<bool>(), 3u32..=6), 0..=2);
    let cut = prop::option::of((0..3, 2u32..=5));
    let model = (profile, holes, 8u32..=40, cut, 0usize..3).prop_map(|(profile, holes, height, cut, unit)| {
        let height = f64::from(height);
        // The box [0, w] x [0, d] is inside every profile except the right
        // triangle, where the farthest hole corner has x/w + y/d <= 0.87.
        let (w, d) = match profile {
            Profile::Rectangle { width, depth } => (width, depth),
            Profile::Triangle { base, altitude } => (base, altitude),
            Profile::Sector { radius, .. } => (radius * 0.7, radius * 0.7),
            Profile::Slot { length, radius } => (length, 2.0 * radius),
        };
        let holes = holes
            .into_iter()
            .enumerate()
            .map(|(i, (round, size))| {
                let center = [[0.22 * w, 0.23 * d], [0.52 * w, 0.23 * d]][i];
                let radius = libm::fmin(w, d) * f64::from(size) / 100.0;
                if round {
                    Hole::Circle { center, radius }
                } else {
                    Hole::Square {
                        center,
                        side: 2.0 * radius,
                    }
                }
            })
            .collect();
        // The nearest hole is at least 16% of the width from the left edge.
        let mutation = cut
            .filter(|_| matches!(profile, Profile::Rectangle { .. }))
            .map(|(kind, size)| {
                let distance = libm::fmin(libm::fmin(w, d), height) * f64::from(size) / 40.0;
                match kind {
                    0 => Mutation::Fillet { radius: distance },
                    1 => Mutation::Chamfer { leg: distance },
                    _ => Mutation::Cube { side: 2.0 * distance },
                }
            });
        Model {
            units: [Unit::Mm, Unit::Cm, Unit::Inch][unit],
            profile,
            holes,
            height,
            mutation,
        }
    });
    let variation = prop_oneof![
        (any::<[u8; 3]>(), 20u8..=100).prop_map(|(color, opacity)| Variation::Appearance { color, opacity }),
        (0usize..3).prop_map(|i| Variation::ChangeUnits {
            units: [Unit::Mm, Unit::Cm, Unit::Inch][i]
        }),
    ];
    (model, prop::collection::vec(variation, 0..=3)).prop_map(|(model, mut variations)| {
        // defaultLengthUnit is file-wide. Keep at most one effective change.
        let mut changed = false;
        variations.retain(|v| match v {
            Variation::Appearance { .. } => true,
            Variation::ChangeUnits { units } if !changed && *units != model.units => {
                changed = true;
                true
            }
            _ => false,
        });
        TestCase { model, variations }
    })
}
