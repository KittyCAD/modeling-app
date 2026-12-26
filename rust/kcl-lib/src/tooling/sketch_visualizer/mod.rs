//! Static PNG rendering for sketches produced by KCL execution.

mod api;
mod extract;
mod model;
mod render;
mod sampling;
mod scene;
mod types;

#[cfg(test)]
mod tests;

pub(crate) use api::render_sketch_png;
pub(crate) use extract::sketch_polylines_mm;
pub use types::SketchVisualizationError;
