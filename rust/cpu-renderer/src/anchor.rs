use gltf::json::Value;
use image::Rgba;
use image::RgbaImage;
use nalgebra::Matrix2;
use nalgebra::Quaternion;
use nalgebra::UnitQuaternion;
use nalgebra::Vector2;
use nalgebra::Vector3;
use serde::Deserialize;

use crate::KittyCadExtras;
use crate::LINE_WIDTH;
use crate::LineCap;
use crate::ViewProjection;
use crate::WORLD_SCALE;
use crate::draw_line;

const AXIS_LENGTH: f32 = 0.06;
const AXIS_WIDTH: f32 = LINE_WIDTH * 4.0;
const AXIS_GAP: f32 = AXIS_WIDTH * 1.2;
const CIRCLE_RADIUS: f32 = 0.5;
const X_COLOR: Rgba<u8> = Rgba([255, 0, 0, 255]);
const Y_COLOR: Rgba<u8> = Rgba([0, 255, 0, 255]);
const Z_COLOR: Rgba<u8> = Rgba([0, 0, 255, 255]);
const CIRCLE_COLOR: Rgba<u8> = Rgba([211, 211, 211, 255]);

#[derive(Deserialize)]
struct AnchorExtension {
    id: uuid::Uuid,
    origin: Vector3<f64>,
    rotation: Quaternion<f64>,
}

#[derive(Deserialize)]
#[serde(try_from = "AnchorExtension")]
pub(super) struct Anchor {
    world_origin: Vector3<f64>,
    rotation: UnitQuaternion<f64>,
}

#[derive(Debug, thiserror::Error)]
enum InvalidAnchor {
    #[error("anchor {0} has a non-finite origin")]
    Origin(uuid::Uuid),
    #[error("anchor {0} rotation must be a finite, nonzero quaternion")]
    Rotation(uuid::Uuid),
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
        let AnchorExtension { id, origin, rotation } = extension;
        let world_origin = origin * f64::from(WORLD_SCALE);
        if !world_origin.iter().all(|coordinate| coordinate.is_finite()) {
            return Err(InvalidAnchor::Origin(id));
        }
        // Scale before normalization so squaring finite components cannot overflow or underflow.
        let scale = rotation.coords.amax();
        if scale == 0.0 || !rotation.coords.iter().all(|component| component.is_finite()) {
            return Err(InvalidAnchor::Rotation(id));
        }
        Ok(Self {
            world_origin,
            rotation: UnitQuaternion::new_normalize(rotation / scale),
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

    pub(super) fn world_origin(&self) -> Vector3<f64> {
        self.world_origin
    }
}

pub(super) fn draw_anchors(image: &mut RgbaImage, anchors: &[Anchor], view: ViewProjection) {
    let axis_length = AXIS_LENGTH * view.width.min(view.height) as f32;
    let mut anchors: Vec<_> = anchors
        .iter()
        .map(|anchor| (view.project(anchor.world_origin.cast()), anchor))
        .collect();
    anchors.sort_by(|(a, _), (b, _)| b.depth.total_cmp(&a.depth));

    for (origin, anchor) in anchors {
        let center = Vector2::new(origin.x, origin.y);
        let project_offset = |local: Vector3<f64>| {
            let direction = (anchor.rotation * local).cast::<f32>();
            Vector2::new(direction.dot(&view.right), -direction.dot(&view.up)) * axis_length
        };
        let [x, y, z] = [Vector3::x(), Vector3::y(), Vector3::z()].map(project_offset);
        fill_planar_circle(image, center, Matrix2::from_columns(&[x, y]) * CIRCLE_RADIUS);
        for (axis, color) in [(x, X_COLOR), (y, Y_COLOR), (z, Z_COLOR)] {
            let length = axis.norm();
            if length <= AXIS_GAP {
                continue;
            }
            let start = center + axis * (AXIS_GAP / length);
            let end = center + axis;
            draw_line(
                image,
                (start.x, start.y),
                (end.x, end.y),
                AXIS_WIDTH,
                color,
                LineCap::Butt,
            );
        }
    }
}

fn fill_planar_circle(image: &mut RgbaImage, center: Vector2<f32>, screen_from_circle: Matrix2<f32>) {
    let Some(circle_from_screen) = screen_from_circle.try_inverse() else {
        return;
    };
    let extent = Vector2::new(screen_from_circle.row(0).norm(), screen_from_circle.row(1).norm());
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
                "origin": [x, 0, 0],
                "rotation": [0, 0, 0, 1],
            })
        };
        let extras = serde_json::json!({"KITTYCAD": {
            "anchor": anchor(1), "anchors": [anchor(2), anchor(3)]
        }});
        let anchors = Anchor::from_extras(KittyCadExtras::from_extras(&extras).unwrap()).unwrap();
        let origins: Vec<_> = anchors.iter().map(|anchor| anchor.world_origin().x).collect();
        assert_eq!(origins, [1000.0, 2000.0, 3000.0]);
    }

    #[test]
    fn rejects_malformed_anchor_list() {
        let extras = serde_json::json!({"KITTYCAD": {"anchors": null}});
        assert!(matches!(
            Anchor::from_extras(KittyCadExtras::from_extras(&extras).unwrap()),
            Err(AnchorError::ExpectedArray)
        ));
    }

    #[test]
    fn deserializes_anchor_origin_and_xyzw_rotation() {
        let id = uuid::Uuid::nil();
        let anchor: Anchor = serde_json::from_value(serde_json::json!({
            "id": id,
            "origin": [1.0, 2.0, 3.0],
            "rotation": [0.0, 0.0, 2.0, 2.0],
        }))
        .unwrap();

        assert_eq!(anchor.world_origin, Vector3::new(1000.0, 2000.0, 3000.0));
        assert!((anchor.rotation * Vector3::x() - Vector3::y()).norm() < 1.0e-6);
    }

    #[test]
    fn preserves_double_precision_rotation_components() {
        let anchor: Anchor = serde_json::from_value(serde_json::json!({
            "id": uuid::Uuid::nil(),
            "origin": [0, 0, 0],
            "rotation": [1.0000000001, 0, 0, 1],
        }))
        .unwrap();
        let rotation = anchor.rotation.quaternion();
        assert!((rotation.i / rotation.w - 1.0000000001).abs() < 1e-14);
    }

    #[test]
    fn rejects_origin_that_overflows_world_coordinates() {
        let anchor = serde_json::from_value::<Anchor>(serde_json::json!({
            "id": uuid::Uuid::nil(),
            "origin": [f64::MAX, 0.0, 0.0],
            "rotation": [0.0, 0.0, 0.0, 1.0],
        }));
        assert!(anchor.is_err());
    }

    #[test]
    fn rejects_zero_anchor_rotation() {
        let anchor = serde_json::from_value::<Anchor>(serde_json::json!({
            "id": uuid::Uuid::nil(),
            "origin": [1.0, 2.0, 3.0],
            "rotation": [0.0, 0.0, 0.0, 0.0],
        }));
        assert!(anchor.is_err());
    }

    #[test]
    fn draws_equal_width_axes_with_a_gap_and_fills_the_foreshortened_xy_circle() {
        let up = Vec3::new(0.0, 0.5, -0.75_f32.sqrt());
        let view = ViewProjection {
            center: Vec3::zeros(),
            forward: up.cross(&Vec3::x()),
            right: Vec3::x(),
            up,
            scale: 2.0,
            width: 1200,
            height: 1000,
        };
        let anchor = Anchor {
            world_origin: Vector3::zeros(),
            rotation: UnitQuaternion::identity(),
        };
        let mut image = RgbaImage::from_pixel(view.width, view.height, crate::BACKGROUND);
        draw_anchors(&mut image, &[anchor], view);

        assert_eq!(*image.get_pixel(611, 500), CIRCLE_COLOR);
        assert_eq!(*image.get_pixel(612, 504), X_COLOR);
        assert_eq!(*image.get_pixel(659, 504), X_COLOR);
        assert_eq!(*image.get_pixel(660, 500), crate::BACKGROUND);
        let x_width = (490..510).filter(|&y| *image.get_pixel(650, y) == X_COLOR).count();
        let y_width = (590..610).filter(|&x| *image.get_pixel(x, 475) == Y_COLOR).count();
        let z_width = (590..610).filter(|&x| *image.get_pixel(x, 540) == Z_COLOR).count();
        assert_eq!([x_width, y_width, z_width], [10; 3]);
        assert_eq!(*image.get_pixel(579, 506), CIRCLE_COLOR);
        assert_eq!(*image.get_pixel(579, 511), crate::BACKGROUND);
        assert_eq!(*image.get_pixel(579, 521), crate::BACKGROUND);
    }

    #[test]
    fn closer_anchors_cover_farther_anchors_and_the_model() {
        let view = ViewProjection {
            center: Vec3::zeros(),
            forward: -Vec3::z(),
            right: Vec3::x(),
            up: Vec3::y(),
            scale: 1.0,
            width: 1000,
            height: 1000,
        };
        let near = Anchor {
            world_origin: Vector3::new(0.0, 0.0, 10.0),
            rotation: UnitQuaternion::identity(),
        };
        let far = Anchor {
            world_origin: Vector3::zeros(),
            rotation: UnitQuaternion::from_axis_angle(&Vector3::z_axis(), -std::f64::consts::FRAC_PI_2),
        };
        let anchors = [near, far];
        let mut image = RgbaImage::from_pixel(view.width, view.height, crate::EDGE_COLOR);
        draw_anchors(&mut image, &anchors[1..], view);
        assert_eq!(*image.get_pixel(500, 500), CIRCLE_COLOR);
        assert_eq!(*image.get_pixel(545, 500), Y_COLOR);
        draw_anchors(&mut image, &anchors, view);
        assert_eq!(*image.get_pixel(545, 500), X_COLOR);
    }
}
