use std::fmt::Write;

use serde::Serialize;

use crate::model::*;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub enum Stage {
    Plain,
    Mutated,
    Varied,
}

#[derive(Debug)]
pub struct Source {
    pub stage: Stage,
    pub code: String,
    pub binding: &'static str,
}

pub fn sources(case: &TestCase) -> Vec<Source> {
    let mut programs = vec![render(case, Stage::Plain)];
    if case.model.mutation.is_some() {
        programs.push(render(case, Stage::Mutated));
    }
    if !case.variations.is_empty() {
        programs.push(render(case, Stage::Varied));
    }
    programs
}

fn render(case: &TestCase, stage: Stage) -> Source {
    let model = &case.model;
    let mut units = model.units;
    let mut finish = String::new();
    if stage == Stage::Varied {
        for variation in &case.variations {
            match *variation {
                Variation::ChangeUnits { units: u } => units = u,
                Variation::Appearance {
                    color: [r, g, b],
                    opacity,
                } => {
                    writeln!(
                        finish,
                        "  |> appearance(color = \"#{r:02x}{g:02x}{b:02x}\", opacity = {opacity})"
                    )
                    .unwrap();
                }
            }
        }
    }
    let (unit, scale) = match units {
        Unit::Mm => ("mm", 1.0),
        Unit::Cm => ("cm", 10.0),
        Unit::Inch => ("in", 25.4),
    };
    let length = |v: f64| (v / scale).to_string();
    let point = |x: f64, y: f64| format!("[var {}, var {}]", length(x), length(y));
    let line = |a: &str, b: &str| format!("line(start = {a}, end = {b})");
    let arc = |a: &str, b: &str, c: &str| format!("arc(start = {a}, end = {b}, center = {c}, direction = CCW)");
    let rect = |x: f64, y: f64, w: f64, d: f64| {
        let (a, b, c, e) = (point(x, y), point(x + w, y), point(x + w, y + d), point(x, y + d));
        [line(&a, &b), line(&b, &c), line(&c, &e), line(&e, &a)]
    };
    let mut code = format!("@settings(kclVersion = 3.0, defaultLengthUnit = {unit})\n\noutline = sketch(on = XY) {{\n");
    let segments = match model.profile {
        Profile::Rectangle { width, depth } => rect(0.0, 0.0, width, depth).to_vec(),
        Profile::Triangle { base, altitude } => {
            let (a, b, c) = (point(0.0, 0.0), point(base, 0.0), point(0.0, altitude));
            vec![line(&a, &b), line(&b, &c), line(&c, &a)]
        }
        Profile::Sector { radius: r, angle: t } => {
            let (a, b, c) = (
                point(0.0, 0.0),
                point(r, 0.0),
                point(r * libm::cos(t), r * libm::sin(t)),
            );
            vec![line(&a, &b), arc(&b, &c, &a), line(&c, &a)]
        }
        Profile::Slot { length: l, radius: r } => {
            let (a, b, c, d) = (point(0.0, 0.0), point(l, 0.0), point(l, 2.0 * r), point(0.0, 2.0 * r));
            vec![
                line(&a, &b),
                arc(&b, &c, &point(l, r)),
                line(&c, &d),
                arc(&d, &a, &point(0.0, r)),
            ]
        }
    };
    for (i, segment) in segments.iter().enumerate() {
        writeln!(code, "  edge{i} = {segment}").unwrap();
    }
    for (i, hole) in model.holes.iter().enumerate() {
        match *hole {
            Hole::Circle { center: [x, y], radius } => {
                writeln!(
                    code,
                    "  hole{i} = circle(start = {}, center = {})",
                    point(x + radius, y),
                    point(x, y)
                )
                .unwrap();
            }
            Hole::Square { center: [x, y], side } => {
                for (j, segment) in rect(x - side / 2.0, y - side / 2.0, side, side).iter().enumerate() {
                    writeln!(code, "  hole{i}edge{j} = {segment}").unwrap();
                }
            }
        }
    }
    code.push_str("}\nsection = region(segments = [outline.edge0, outline.edge1])\n");
    let extrusion = format!("extrude(section, length = {})", length(model.height));
    let cut = if stage == Stage::Plain { None } else { model.mutation };
    if cut.is_some() {
        writeln!(code, "base = {extrusion}").unwrap();
    }
    let edge = "[{ sideFaces = [section.tags.edge3, section.tags.edge0] }]";
    let solid = match cut {
        None => extrusion,
        Some(Mutation::Chamfer { leg }) => format!("chamfer(base, edges = {edge}, length = {})", length(leg)),
        Some(Mutation::Fillet { radius }) => format!("fillet(base, edges = {edge}, radius = {})", length(radius)),
        Some(Mutation::Cube { side }) => {
            code.push_str("toolSketch = sketch(on = XY) {\n");
            for (i, segment) in rect(-side / 2.0, -side / 2.0, side, side).iter().enumerate() {
                writeln!(code, "  side{i} = {segment}").unwrap();
            }
            code.push_str("}\ntoolRegion = region(segments = [toolSketch.side0, toolSketch.side1])\n");
            writeln!(code, "tool = extrude(toolRegion, length = {})", length(side)).unwrap();
            // KclValue::from(Vec<Solid>) unwraps a single remaining body.
            "subtract([base], tools = [tool])".to_owned()
        }
    };
    writeln!(code, "body = {solid}").unwrap();
    code.push_str(&finish);
    Source {
        stage,
        code,
        binding: "body",
    }
}
