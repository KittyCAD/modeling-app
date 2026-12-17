//! Input from the browser's 3DM reader. World coordinates are meters, Z up.
//! Trim coordinates are surface parameters.

use serde::Deserialize;

pub const VERSION: u32 = 1;
pub type Point = [f64; 3];
pub type Uv = [f64; 2];
pub type Oriented = (usize, i8);

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub version: u32,
    pub brep: Brep,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Brep {
    pub surfaces: Vec<Surface>,
    pub faces: Vec<Face>,
    pub loops: Vec<TrimLoop>,
    #[serde(rename = "curves2D")]
    pub curves2d: Vec<Curve>,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Surface {
    Plane { plane: Box<Plane> },
    Nurbs { nurbs: Box<Nurbs> },
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Plane {
    #[serde(default)]
    pub origin: Point,
    #[serde(default = "x_axis")]
    pub x_axis: Point,
    #[serde(default = "y_axis")]
    pub y_axis: Point,
}
fn x_axis() -> Point {
    [1.0, 0.0, 0.0]
}
fn y_axis() -> Point {
    [0.0, 1.0, 0.0]
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Nurbs {
    #[serde(default)]
    pub closed: [bool; 2],
    pub control_points: Vec<Point>,
    #[serde(default)]
    pub weights: Vec<f64>,
    pub knot_vector: Vec<f64>,
    pub num_control_points: [usize; 2],
    pub num_knots: [usize; 2],
    pub order: [usize; 2],
}

#[derive(Debug, Deserialize)]
pub struct Face {
    pub surface: Oriented,
    pub loops: Vec<Oriented>,
}

#[derive(Debug, Deserialize)]
pub struct TrimLoop {
    #[serde(default)]
    pub traces: Vec<Trace>,
}

#[derive(Debug, Deserialize)]
pub struct Trace {
    pub curve: Oriented,
    pub t: [f64; 2],
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Curve {
    Polyline { points: Vec<Uv> },
    Line { line: Line },
    Circle { circle: Circle },
    Nurbs { nurbs: NurbsCurve },
}

#[derive(Debug, Deserialize)]
pub struct Line {
    #[serde(default)]
    pub origin: Uv,
    pub direction: Uv,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Circle {
    #[serde(default)]
    pub origin: Uv,
    pub radius: f64,
    #[serde(default = "uv_x_axis")]
    pub x_axis: Uv,
    #[serde(default = "uv_y_axis")]
    pub y_axis: Uv,
}
fn uv_x_axis() -> Uv {
    [1.0, 0.0]
}
fn uv_y_axis() -> Uv {
    [0.0, 1.0]
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NurbsCurve {
    pub control_points: Vec<Uv>,
    #[serde(default)]
    pub weights: Vec<f64>,
    pub knot_vector: Vec<f64>,
    pub order: usize,
}
