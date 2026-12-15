import unittest

import trimesh

from compare_occt import compare


class CompareGeometry(unittest.TestCase):
    def test_same_box_with_different_triangulations(self):
        box = trimesh.creation.box([100, 100, 100])
        self.assertTrue(compare(box, box.subdivide())["surface_match"])

    def test_missing_crossbar_leaves_bounds_unchanged(self):
        rails = trimesh.util.concatenate([
            trimesh.creation.box([10, 100, 10]).apply_translation([x, 0, 0])
            for x in (-45, 45)
        ])
        frame = trimesh.util.concatenate([rails, trimesh.creation.box([80, 10, 10])])
        result = compare(frame, rails)
        self.assertEqual(result["bounds_error_mm"], 0)
        self.assertGreater(result["zoo_unmatched"], 0.2)
        self.assertLess(result["occt_unmatched"], 0.01)
        self.assertFalse(result["surface_match"])

    def test_moving_an_interior_part_preserves_area_volume_and_bounds(self):
        outer = trimesh.creation.box([100, 100, 100])
        inner = trimesh.creation.box([20, 20, 20])
        original = trimesh.util.concatenate([outer, inner])
        moved = trimesh.util.concatenate([outer, inner.apply_translation([25, 0, 0])])
        result = compare(original, moved)
        self.assertEqual(result["bounds_error_mm"], 0)
        self.assertAlmostEqual(result["relative_area_delta"], 0)
        self.assertGreater(result["zoo_unmatched"], 0.01)
        self.assertGreater(result["occt_unmatched"], 0.01)
        self.assertFalse(result["surface_match"])


if __name__ == "__main__":
    unittest.main()
