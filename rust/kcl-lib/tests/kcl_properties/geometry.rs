use std::f64::consts::FRAC_PI_2;
use std::f64::consts::FRAC_PI_4;
use std::f64::consts::PI;

use serde::Serialize;

use crate::model::Hole;
use crate::model::Model;
use crate::model::Mutation;
use crate::model::Profile;

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct Measurements {
    pub volume: f64,
    pub surface_area: f64,
    pub center: [f64; 3],
    pub dimensions: [f64; 3],
}

#[derive(Debug, Serialize)]
pub struct Expected {
    pub plain: Measurements,
    pub removed_volume: Option<f64>,
    pub curved_cut: bool,
}

pub fn calculate(model: &Model) -> Expected {
    let h = model.height;
    let (mut area, mut perimeter, [xmin, ymin, xmax, ymax]) = match model.profile {
        Profile::Rectangle { width: w, depth: d } => (w * d, 2.0 * (w + d), [0.0, 0.0, w, d]),
        Profile::Triangle { base: b, altitude: a } => (a * b / 2.0, a + b + libm::hypot(a, b), [0.0, 0.0, b, a]),
        Profile::Sector { radius: r, angle: t } => {
            // The sector starts on +X and sweeps counterclockwise.
            let xmin = if t >= PI { -r } else { libm::fmin(r * libm::cos(t), 0.0) };
            let ymin = if t >= 3.0 * FRAC_PI_2 {
                -r
            } else {
                libm::fmin(r * libm::sin(t), 0.0)
            };
            let ymax = if t >= FRAC_PI_2 { r } else { r * libm::sin(t) };
            (r * r * t / 2.0, r * (2.0 + t), [xmin, ymin, r, ymax])
        }
        Profile::Slot { length: l, radius: r } => (
            2.0 * r * l + PI * r * r,
            2.0 * l + 2.0 * PI * r,
            [-r, 0.0, l + r, 2.0 * r],
        ),
    };
    for hole in &model.holes {
        let (a, p) = match *hole {
            Hole::Circle { radius: r, .. } => (PI * r * r, 2.0 * PI * r),
            Hole::Square { side: s, .. } => (s * s, 4.0 * s),
        };
        area -= a;
        perimeter += p;
    }
    let removed_volume = model.mutation.map(|cut| match cut {
        Mutation::Fillet { radius: r } => h * r * r * (1.0 - FRAC_PI_4),
        Mutation::Chamfer { leg: d } => h * d * d / 2.0,
        Mutation::Cube { side: s } => libm::fmin(s / 2.0, xmax) * libm::fmin(s / 2.0, ymax) * libm::fmin(s, h),
    });
    Expected {
        plain: Measurements {
            volume: area * h,
            surface_area: 2.0 * area + perimeter * h,
            center: [(xmin + xmax) / 2.0, (ymin + ymax) / 2.0, h / 2.0],
            dimensions: [xmax - xmin, ymax - ymin, h],
        },
        removed_volume,
        curved_cut: matches!(model.mutation, Some(Mutation::Fillet { .. })),
    }
}

#[test]
fn hand_calculated_prisms() {
    use crate::model::Unit;

    let mut model = Model {
        profile: Profile::Rectangle {
            width: 20.0,
            depth: 10.0,
        },
        units: Unit::Mm,
        height: 5.0,
        holes: vec![Hole::Square {
            center: [10.0, 5.0],
            side: 2.0,
        }],
        mutation: None,
    };
    assert_eq!(
        calculate(&model).plain,
        Measurements {
            volume: 980.0,
            surface_area: 732.0,
            center: [10.0, 5.0, 2.5],
            dimensions: [20.0, 10.0, 5.0]
        }
    );
    for (cut, removed) in [
        (Mutation::Cube { side: 4.0 }, 16.0),
        (Mutation::Fillet { radius: 2.0 }, 20.0 - 5.0 * PI),
        (Mutation::Chamfer { leg: 2.0 }, 10.0),
    ] {
        model.mutation = Some(cut);
        approx::assert_abs_diff_eq!(calculate(&model).removed_volume.unwrap(), removed, epsilon = 1e-12);
    }
    model.mutation = None;
    model.holes.clear();
    for (profile, volume, surface, center, dimensions) in [
        (
            Profile::Triangle {
                base: 3.0,
                altitude: 4.0,
            },
            30.0,
            72.0,
            [1.5, 2.0, 2.5],
            [3.0, 4.0, 5.0],
        ),
        (
            Profile::Slot {
                length: 10.0,
                radius: 2.0,
            },
            200.0 + 20.0 * PI,
            180.0 + 28.0 * PI,
            [5.0, 2.0, 2.5],
            [14.0, 4.0, 5.0],
        ),
        (
            Profile::Sector {
                radius: 2.0,
                angle: 3.0 * FRAC_PI_2,
            },
            15.0 * PI,
            20.0 + 21.0 * PI,
            [0.0, 0.0, 2.5],
            [4.0, 4.0, 5.0],
        ),
        (
            Profile::Sector {
                radius: 2.0,
                angle: 2.0 * PI / 3.0,
            },
            20.0 * PI / 3.0,
            20.0 + 28.0 * PI / 3.0,
            [0.5, 1.0, 2.5],
            [3.0, 2.0, 5.0],
        ),
    ] {
        model.profile = profile;
        let m = calculate(&model).plain;
        approx::assert_abs_diff_eq!(m.volume, volume, epsilon = 1e-12);
        approx::assert_abs_diff_eq!(m.surface_area, surface, epsilon = 1e-12);
        approx::assert_abs_diff_eq!(m.center.as_slice(), center.as_slice(), epsilon = 1e-12);
        approx::assert_abs_diff_eq!(m.dimensions.as_slice(), dimensions.as_slice(), epsilon = 1e-12);
    }
}
