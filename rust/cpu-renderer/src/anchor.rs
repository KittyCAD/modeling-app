use nalgebra::Quaternion;
use nalgebra::UnitQuaternion;
use serde::Deserialize;
use serde::Deserializer;

use crate::Vec3;

/// The wire format of the Anchor in GLTF extras
#[derive(Deserialize)]
pub struct AnchorExtension {
    id: uuid::Uuid,
    origin: Vec3,
    #[serde(deserialize_with = "deserialize_rotation")]
    rotation: UnitQuaternion<f32>,
}

fn deserialize_rotation<'de, D>(deserializer: D) -> Result<UnitQuaternion<f32>, D::Error>
where
    D: Deserializer<'de>,
{
    let rotation = Quaternion::<f32>::deserialize(deserializer)?.cast::<f64>();
    let norm = rotation.norm();
    if !norm.is_finite() || norm == 0.0 {
        return Err(serde::de::Error::custom(
            "rotation must be a finite, nonzero quaternion",
        ));
    }
    Ok(UnitQuaternion::new_unchecked((rotation / norm).cast()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deserializes_anchor_origin_and_xyzw_rotation() {
        let id = uuid::Uuid::nil();
        let anchor: AnchorExtension = serde_json::from_value(serde_json::json!({
            "id": id,
            "origin": [1.0, 2.0, 3.0],
            "rotation": [0.0, 0.0, 2.0, 2.0],
        }))
        .unwrap();

        assert_eq!(anchor.id, id);
        assert_eq!(anchor.origin, Vec3::new(1.0, 2.0, 3.0));
        assert!((anchor.rotation * Vec3::x() - Vec3::y()).norm() < 1.0e-6);
    }

    #[test]
    fn rejects_zero_anchor_rotation() {
        let anchor = serde_json::from_value::<AnchorExtension>(serde_json::json!({
            "id": uuid::Uuid::nil(),
            "origin": [1.0, 2.0, 3.0],
            "rotation": [0.0, 0.0, 0.0, 0.0],
        }));
        assert!(anchor.is_err());
    }
}
