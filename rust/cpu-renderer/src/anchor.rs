use gltf::json::Value;
use image::Rgba;
use image::RgbaImage;
use nalgebra::Matrix2;
use nalgebra::Quaternion;
use nalgebra::UnitQuaternion;
use nalgebra::Vector2;
use nalgebra::Vector3;
use serde::Deserialize;

use crate::FRAME_PADDING;
use crate::ImageSize;
use crate::KittyCadExtras;
use crate::LineCap;
use crate::ViewProjection;
use crate::Viewport;
use crate::WORLD_SCALE;
use crate::draw_line;

const AXIS_LENGTH_RATIO: f32 = 0.06;
const AXIS_WIDTH_RATIO: f32 = 0.0075;
const MIN_AXIS_WIDTH: f32 = 4.0;
const MIN_AXIS_LENGTH: f32 = 3.0 * MIN_AXIS_WIDTH;
const AXIS_GAP_RATIO: f32 = 0.01;

const CIRCLE_RADIUS: f32 = 0.5;
const X_COLOR: Rgba<u8> = Rgba([255, 0, 0, 255]);
const Y_COLOR: Rgba<u8> = Rgba([0, 255, 0, 255]);
const Z_COLOR: Rgba<u8> = Rgba([0, 0, 255, 255]);
const CIRCLE_COLOR: Rgba<u8> = Rgba([211, 211, 211, 255]);

#[derive(Deserialize)]
struct AnchorExtension {
    id: uuid::Uuid,
    location: Vector3<f64>,
    orientation: Quaternion<f64>,
}

#[derive(Deserialize)]
#[serde(try_from = "AnchorExtension")]
pub(super) struct Anchor {
    location: Vector3<f64>,
    orientation: UnitQuaternion<f64>,
}

#[derive(Debug, thiserror::Error)]
enum InvalidAnchor {
    #[error("anchor {0} has a non-finite location")]
    Location(uuid::Uuid),
    #[error("anchor {0} orientation must be a finite, nonzero quaternion")]
    Orientation(uuid::Uuid),
}

#[derive(Debug, thiserror::Error)]
pub(super) enum AnchorError {
    #[error("KITTYCAD.anchors must be an array")]
    ExpectedArray,
    #[error(transparent)]
    Invalid(#[from] serde_json::Error),
}

impl TryFrom<AnchorExtension> for Anchor {
    type Error = InvalidAnchor;

    fn try_from(extension: AnchorExtension) -> Result<Self, Self::Error> {
        let AnchorExtension {
            id,
            location,
            orientation,
        } = extension;
        let location = location * f64::from(WORLD_SCALE);
        if !location.iter().all(|coordinate| coordinate.is_finite()) {
            return Err(InvalidAnchor::Location(id));
        }
        // Scale before normalization so squaring finite components cannot overflow or underflow.
        let scale = orientation.coords.amax();
        if scale == 0.0 || !orientation.coords.iter().all(|component| component.is_finite()) {
            return Err(InvalidAnchor::Orientation(id));
        }
        Ok(Self {
            location,
            orientation: UnitQuaternion::new_normalize(orientation / scale),
        })
    }
}

impl Anchor {
    pub(super) fn from_extras(KittyCadExtras(metadata): KittyCadExtras<'_>) -> Result<Vec<Self>, AnchorError> {
        let values = match metadata.get("anchors") {
            Some(Value::Array(values)) => values.as_slice(),
            Some(_) => return Err(AnchorError::ExpectedArray),
            None => &[],
        };
        metadata
            .get("anchor")
            .into_iter()
            .chain(values)
            .map(|value| Self::deserialize(value).map_err(AnchorError::from))
            .collect()
    }

    pub(super) fn world_location(&self) -> Vector3<f64> {
        self.location
    }

    fn project(&self, view: ViewProjection) -> ProjectedAnchor {
        let relative = self.location.cast::<f32>() - view.center;
        let project = |v: crate::Vec3| Vector2::new(v.dot(&view.right), -v.dot(&view.up));
        let axes = [Vector3::x(), Vector3::y(), Vector3::z()]
            .map(|local| project((self.orientation * local).cast()) * view.viewport.axis_length);
        ProjectedAnchor {
            offset: project(relative),
            depth: relative.dot(&view.forward),
            axes,
        }
    }
}

struct ProjectedAnchor {
    offset: Vector2<f32>,
    depth: f32,
    axes: [Vector2<f32>; 3],
}

impl ProjectedAnchor {
    fn circle(&self) -> Matrix2<f32> {
        Matrix2::from_columns(&[self.axes[0], self.axes[1]]) * CIRCLE_RADIUS
    }

    fn max_scale(&self, half_frame: Vector2<f32>, axis_radius: f32) -> f32 {
        // Zoom moves the center while the axes and circle stay the same size in pixels.
        let circle = circle_extent(self.circle());
        let mut scale = f32::INFINITY;
        for i in 0..2 {
            let distance = self.offset[i];
            if distance == 0.0 {
                continue;
            }
            let outward = self
                .axes
                .iter()
                .map(|axis| axis[i] * distance.signum())
                .fold(0.0, libm::fmaxf);
            let reach = libm::fmaxf(circle[i], outward + axis_radius);
            scale = libm::fminf(scale, (half_frame[i] - reach) / libm::fabsf(distance));
        }
        scale
    }
}

pub(super) struct FittedView {
    projection: ViewProjection,
    anchors: Vec<ProjectedAnchor>,
}

impl Viewport {
    pub(super) fn fit(crop: ImageSize, limit: ImageSize, farthest: Vector2<f32>) -> Self {
        // Bound each marker by its longest possible axis plus half a stroke.
        // The shorter side determines both, so grow the crop until it fits or hits the preset.
        let mut width = crop.x;
        let mut height = crop.y;
        loop {
            let viewport = Self::new(width, height);
            let reach = viewport.axis_length + viewport.axis_width * 0.5;
            let required = |distance: f32| libm::ceilf((distance + reach) / (0.5 - FRAME_PADDING)) as u32;
            let next_width = width.max(required(farthest.x)).min(limit.x);
            let next_height = height.max(required(farthest.y)).min(limit.y);
            if next_width == width && next_height == height {
                return viewport;
            }
            width = next_width;
            height = next_height;
        }
    }

    pub(super) fn new(width: u32, height: u32) -> Self {
        let short_side = width.min(height) as f32;
        Self {
            width,
            height,
            midpoint: Vector2::new(width as f32, height as f32) * 0.5,
            axis_length: libm::fmaxf(AXIS_LENGTH_RATIO * short_side, MIN_AXIS_LENGTH),
            axis_width: libm::fmaxf(AXIS_WIDTH_RATIO * short_side, MIN_AXIS_WIDTH),
            axis_gap: AXIS_GAP_RATIO * short_side,
        }
    }
}

impl ViewProjection {
    pub(super) fn fit_anchors(mut self, anchors: &[Anchor]) -> FittedView {
        if anchors.is_empty() {
            return FittedView {
                projection: self,
                anchors: Vec::new(),
            };
        }
        let half_frame = self.viewport.midpoint * (1.0 - 2.0 * FRAME_PADDING);
        let axis_radius = self.viewport.axis_width * 0.5;
        let mut projected = Vec::with_capacity(anchors.len());
        for anchor in anchors {
            let marker = anchor.project(self);
            self.scale = libm::fminf(self.scale, marker.max_scale(half_frame, axis_radius));
            projected.push(marker);
        }
        projected.sort_by(|a, b| b.depth.total_cmp(&a.depth));
        FittedView {
            projection: self,
            anchors: projected,
        }
    }
}

impl FittedView {
    pub(super) fn projection(&self) -> ViewProjection {
        self.projection
    }

    pub(super) fn draw_anchors(&self, image: &mut RgbaImage) {
        let view = self.projection;
        let Viewport {
            axis_width,
            axis_gap,
            midpoint,
            ..
        } = view.viewport;
        for anchor in &self.anchors {
            let center = midpoint + anchor.offset * view.scale;
            let [x, y, z] = anchor.axes;
            fill_planar_circle(image, center, anchor.circle());
            for (axis, color) in [(x, X_COLOR), (y, Y_COLOR), (z, Z_COLOR)] {
                let length = axis.norm();
                if length <= axis_gap {
                    continue;
                }
                let start = center + axis * (axis_gap / length);
                let end = center + axis;
                draw_line(
                    image,
                    (start.x, start.y),
                    (end.x, end.y),
                    axis_width,
                    color,
                    LineCap::Butt,
                );
            }
        }
    }
}

fn circle_extent(screen_from_circle: Matrix2<f32>) -> Vector2<f32> {
    Vector2::new(screen_from_circle.row(0).norm(), screen_from_circle.row(1).norm())
}

fn fill_planar_circle(image: &mut RgbaImage, center: Vector2<f32>, screen_from_circle: Matrix2<f32>) {
    let Some(circle_from_screen) = screen_from_circle.try_inverse() else {
        return;
    };
    let extent = circle_extent(screen_from_circle);
    let [min_x, min_y] = (center - extent).map(|value| libm::floorf(value) as u32).into();
    let [end_x, end_y] = (center + extent).map(|value| libm::ceilf(value) as u32).into();
    for y in min_y..end_y.min(image.height()) {
        for x in min_x..end_x.min(image.width()) {
            let offset = Vector2::new(x as f32 + 0.5, y as f32 + 0.5) - center;
            if (circle_from_screen * offset).norm_squared() <= 1.0 {
                image.put_pixel(x, y, CIRCLE_COLOR);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Vec3;

    #[test]
    fn reads_single_anchor_before_anchor_list() {
        let anchor = |x| {
            serde_json::json!({
                "id": uuid::Uuid::nil(),
                "location": [x, 0, 0],
                "orientation": [0, 0, 0, 1],
            })
        };
        let extras = gltf::json::Extras::from([(
            "KITTYCAD".into(),
            serde_json::json!({
                "anchor": anchor(1), "anchors": [anchor(2), anchor(3)]
            }),
        )]);
        let anchors = Anchor::from_extras(KittyCadExtras::from_extras(&extras).unwrap()).unwrap();
        let locations: Vec<_> = anchors.iter().map(|anchor| anchor.world_location().x).collect();
        assert_eq!(locations, [1000.0, 2000.0, 3000.0]);
    }

    #[test]
    fn rejects_malformed_anchor_list() {
        let extras = gltf::json::Extras::from([("KITTYCAD".into(), serde_json::json!({"anchors": null}))]);
        assert!(matches!(
            Anchor::from_extras(KittyCadExtras::from_extras(&extras).unwrap()),
            Err(AnchorError::ExpectedArray)
        ));
    }

    #[test]
    fn deserializes_anchor_location_and_xyzw_orientation() {
        let id = uuid::Uuid::nil();
        let anchor: Anchor = serde_json::from_value(serde_json::json!({
            "id": id,
            "location": [1.0, 2.0, 3.0],
            "orientation": [0.0, 0.0, 2.0, 2.0],
        }))
        .unwrap();

        assert_eq!(anchor.location, Vector3::new(1000.0, 2000.0, 3000.0));
        assert!((anchor.orientation * Vector3::x() - Vector3::y()).norm() < 1.0e-6);
    }

    #[test]
    fn preserves_double_precision_orientation_components() {
        let anchor: Anchor = serde_json::from_value(serde_json::json!({
            "id": uuid::Uuid::nil(),
            "location": [0, 0, 0],
            "orientation": [1.0000000001, 0, 0, 1],
        }))
        .unwrap();
        let orientation = anchor.orientation.quaternion();
        assert!((orientation.i / orientation.w - 1.0000000001).abs() < 1e-14);
    }

    #[test]
    fn rejects_location_that_overflows_world_coordinates() {
        let anchor = serde_json::from_value::<Anchor>(serde_json::json!({
            "id": uuid::Uuid::nil(),
            "location": [f64::MAX, 0.0, 0.0],
            "orientation": [0.0, 0.0, 0.0, 1.0],
        }));
        assert!(anchor.is_err());
    }

    #[test]
    fn rejects_zero_anchor_orientation() {
        let anchor = serde_json::from_value::<Anchor>(serde_json::json!({
            "id": uuid::Uuid::nil(),
            "location": [1.0, 2.0, 3.0],
            "orientation": [0.0, 0.0, 0.0, 0.0],
        }));
        assert!(anchor.is_err());
    }

    #[test]
    fn draws_equal_width_axes_with_a_gap_and_fills_the_foreshortened_xy_circle() {
        let up = Vec3::new(0.0, 0.5, -0.75_f32.sqrt());
        let view = ViewProjection {
            forward: up.cross(&Vec3::x()),
            up,
            scale: 2.0,
            ..ViewProjection::front_view(1200, 1000)
        };
        let anchor = Anchor {
            location: Vector3::zeros(),
            orientation: UnitQuaternion::identity(),
        };
        let mut image = RgbaImage::from_pixel(view.viewport.width, view.viewport.height, crate::BACKGROUND);
        view.fit_anchors(&[anchor]).draw_anchors(&mut image);

        assert_eq!(*image.get_pixel(609, 500), CIRCLE_COLOR);
        assert_eq!(*image.get_pixel(610, 503), X_COLOR);
        assert_eq!(*image.get_pixel(659, 503), X_COLOR);
        assert_eq!(*image.get_pixel(660, 500), crate::BACKGROUND);
        let x_width = (490..510).filter(|&y| *image.get_pixel(650, y) == X_COLOR).count();
        let y_width = (590..610).filter(|&x| *image.get_pixel(x, 475) == Y_COLOR).count();
        let z_width = (590..610).filter(|&x| *image.get_pixel(x, 540) == Z_COLOR).count();
        assert_eq!([x_width, y_width, z_width], [8; 3]);
        assert_eq!(*image.get_pixel(579, 506), CIRCLE_COLOR);
        assert_eq!(*image.get_pixel(579, 511), crate::BACKGROUND);
        assert_eq!(*image.get_pixel(579, 521), crate::BACKGROUND);
    }

    #[test]
    fn framing_keeps_outward_axes_and_circles_inside_the_margin() {
        let basis = ViewProjection::from_points([Vec3::zeros()], 1024, 1024).unwrap();
        let corner = basis.right + basis.up;
        let view = ViewProjection::from_points([-corner, corner], 1024, 1024).unwrap();
        let orientation = UnitQuaternion::from_matrix(&nalgebra::Matrix3::from_columns(&[
            basis.right.cast(),
            basis.up.cast(),
            -basis.forward.cast(),
        ]));
        let anchors = [corner, -corner].map(|point| Anchor {
            location: point.cast(),
            orientation,
        });
        for anchor in anchors {
            let fitted = view.fit_anchors(&[anchor]);
            let mut image = RgbaImage::from_pixel(view.viewport.width, view.viewport.height, crate::BACKGROUND);
            fitted.draw_anchors(&mut image);
            for color in [X_COLOR, Y_COLOR, CIRCLE_COLOR] {
                assert!(image.pixels().any(|pixel| *pixel == color));
            }
            for (x, y, pixel) in image.enumerate_pixels() {
                if *pixel != crate::BACKGROUND {
                    assert!((51..973).contains(&x) && (51..973).contains(&y), "pixel at ({x}, {y})");
                }
            }
        }
    }

    #[test]
    fn expands_the_crop_before_zooming_out_for_an_off_center_anchor() {
        let basis = ViewProjection::from_points([Vec3::zeros()], 1024, 1024).unwrap();
        let orientation = UnitQuaternion::from_matrix(&nalgebra::Matrix3::from_columns(&[
            basis.right.cast(),
            basis.up.cast(),
            -basis.forward.cast(),
        ]));
        for (long, short) in [(basis.right, basis.up), (basis.up, basis.right)] {
            let corner = long * 36.0 + short;
            let points = [-corner, corner];
            let original = ViewProjection::from_points(points, 1024, 1024).unwrap();
            let anchor = Anchor {
                location: short.cast(),
                orientation,
            };
            let fitted = ViewProjection::fit(points, &[anchor], 1024, 1024).unwrap();
            let view = fitted.projection();
            assert_eq!(view.scale, original.scale);
            let Viewport { width, height, .. } = view.viewport;
            assert_eq!(width.max(height), 1024);
            assert_eq!(width.min(height), 60);
            let mut image = RgbaImage::from_pixel(width, height, crate::BACKGROUND);
            fitted.draw_anchors(&mut image);
            let color = if width > height { Y_COLOR } else { X_COLOR };
            assert!(image.pixels().any(|pixel| *pixel == color));
            for (x, y, pixel) in image.enumerate_pixels() {
                if *pixel != crate::BACKGROUND {
                    assert!(x >= 3 && x < width - 3 && y >= 3 && y < height - 3);
                }
            }
        }
    }

    #[test]
    fn centered_anchor_keeps_the_model_scale() {
        let view = ViewProjection::from_points([-Vec3::x(), Vec3::x()], 1024, 1024).unwrap();
        let anchor = Anchor {
            location: view.center.cast(),
            orientation: UnitQuaternion::identity(),
        };
        let fitted = view.fit_anchors(&[anchor]).projection();
        assert_eq!(fitted.scale, view.scale);
    }

    #[test]
    fn line_like_model_keeps_its_crop_without_anchors() {
        let basis = ViewProjection::from_points([Vec3::zeros()], 1024, 1024).unwrap();
        let view = ViewProjection::from_points([-basis.right, basis.right], 1024, 1024).unwrap();
        let fitted = view.fit_anchors(&[]).projection();
        assert_eq!((fitted.viewport.width, fitted.viewport.height), (1024, 3));
        assert_eq!(fitted.scale, view.scale);
    }

    #[test]
    fn minimum_length_axes_are_visible_on_a_line_like_model() {
        let basis = ViewProjection::from_points([Vec3::zeros()], 1024, 1024).unwrap();
        let anchor = Anchor {
            location: Vector3::zeros(),
            orientation: UnitQuaternion::from_matrix(&nalgebra::Matrix3::from_columns(&[
                basis.right.cast(),
                basis.up.cast(),
                -basis.forward.cast(),
            ])),
        };
        let fitted = ViewProjection::fit([-basis.right, basis.right], &[anchor], 1024, 1024).unwrap();
        let view = fitted.projection();
        assert_eq!(view.viewport.axis_length, 3.0 * view.viewport.axis_width);
        assert!(
            view.viewport.width.min(view.viewport.height) as f32 * (1.0 - 2.0 * FRAME_PADDING)
                >= 2.0 * MIN_AXIS_LENGTH + MIN_AXIS_WIDTH
        );
        let mut image = RgbaImage::from_pixel(view.viewport.width, view.viewport.height, crate::BACKGROUND);
        fitted.draw_anchors(&mut image);

        let (x, y) = (view.viewport.width / 2, view.viewport.height / 2);
        assert_eq!(*image.get_pixel(x + 11, y), X_COLOR);
        assert_eq!(*image.get_pixel(x + 12, y), crate::BACKGROUND);
        assert_eq!(*image.get_pixel(x, y - 12), Y_COLOR);
        assert_eq!(*image.get_pixel(x, y - 13), crate::BACKGROUND);
    }

    #[test]
    fn scales_axis_gap_and_width_to_the_shorter_side() {
        for (width, height) in [(1024, 180), (180, 1024)] {
            let view = ViewProjection::front_view(width, height);
            let anchor = Anchor {
                location: Vector3::zeros(),
                orientation: UnitQuaternion::identity(),
            };
            let mut image = RgbaImage::from_pixel(width, height, crate::BACKGROUND);
            view.fit_anchors(&[anchor]).draw_anchors(&mut image);

            let (x, y) = (width / 2, height / 2);
            assert_eq!(*image.get_pixel(x + 1, y), CIRCLE_COLOR);
            assert_eq!(*image.get_pixel(x + 2, y), X_COLOR);
            assert_eq!(*image.get_pixel(x + 2, y + 1), X_COLOR);
            assert_eq!(*image.get_pixel(x + 2, y + 2), CIRCLE_COLOR);
            assert_eq!(*image.get_pixel(x, y - 3), Y_COLOR);
        }
    }

    #[test]
    fn closer_anchors_cover_farther_anchors_and_the_model() {
        let view = ViewProjection::front_view(1000, 1000);
        let near = Anchor {
            location: Vector3::new(0.0, 0.0, 10.0),
            orientation: UnitQuaternion::identity(),
        };
        let far = Anchor {
            location: Vector3::zeros(),
            orientation: UnitQuaternion::from_axis_angle(&Vector3::z_axis(), -std::f64::consts::FRAC_PI_2),
        };
        let anchors = [near, far];
        let mut image = RgbaImage::from_pixel(view.viewport.width, view.viewport.height, crate::EDGE_COLOR);
        view.fit_anchors(&anchors[1..]).draw_anchors(&mut image);
        assert_eq!(*image.get_pixel(500, 500), CIRCLE_COLOR);
        assert_eq!(*image.get_pixel(545, 500), Y_COLOR);
        view.fit_anchors(&anchors).draw_anchors(&mut image);
        assert_eq!(*image.get_pixel(545, 500), X_COLOR);
    }
}
