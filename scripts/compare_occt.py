# /// script
# requires-python = ">=3.12,<3.13"
# dependencies = ["numpy==2.5.5", "trimesh==5.2.5", "libigl==2.6.3"]
# ///
"""Compare two glTF scenes in world coordinates, with distances in mm."""
import argparse
import csv
import math
from pathlib import Path
import sys
import json

import igl
import numpy as np
import trimesh


def load(path):
    scene = trimesh.load_scene(path, process=False)
    mesh = trimesh.util.concatenate(
        [part for part in scene.dump() if isinstance(part, trimesh.Trimesh)]
    )
    if mesh.is_empty or not np.isfinite(mesh.vertices).all() or not mesh.area > 0:
        raise ValueError("Expected finite triangle geometry")
    mesh.apply_scale(1000)
    return mesh


def deviation(source, target, tolerance):
    points, _ = trimesh.sample.sample_surface(source, 16384, seed=42)
    squared, _, _ = igl.point_mesh_squared_distance(points, target.vertices, target.faces)
    if not np.isfinite(squared).all():
        raise ValueError("Could not measure surface distance")
    return float(np.mean(squared > tolerance**2)), float(np.sqrt(np.quantile(squared, 0.99)))


def compare(zoo, occt):
    tolerance = max(0.1, zoo.scale * 0.001)
    missing, missing_p99 = deviation(zoo, occt, tolerance)
    extra, extra_p99 = deviation(occt, zoo, tolerance)
    bounds = float(np.abs(zoo.bounds - occt.bounds).max())
    area = float(occt.area / zoo.area - 1)
    return dict(
        surface_match=bool(bounds <= tolerance and max(abs(area), missing, extra) <= 0.01),
        tolerance_mm=float(tolerance),
        bounds_error_mm=bounds,
        relative_area_delta=area,
        zoo_unmatched=missing,
        occt_unmatched=extra,
        zoo_p99_mm=missing_p99,
        occt_p99_mm=extra_p99,
    )


def check_pair(row, root):
    zoo = load(root / row["zoo"])
    occt = load(root / row["occt"])
    metrics = compare(zoo, occt)
    reference, candidate = row["zoo_mm3"], row["occt_mm3"]
    if not (0 < reference < math.inf and 0 <= candidate < math.inf):
        raise ValueError("Expected positive Zoo volume and finite OCCT volume")
    delta = candidate / reference - 1
    return {
        **row,
        **metrics,
        "relative_volume_delta": delta,
        "match": metrics["surface_match"] and abs(delta) <= 0.01,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pairs", type=Path, help="JSONL of source-matched solid exports")
    args = parser.parse_args()
    writer = None
    passed = True
    with args.pairs.open() as pairs:
        for line in pairs:
            row = json.loads(line)
            result = check_pair(row, args.pairs.parent)
            if writer is None:
                writer = csv.DictWriter(sys.stdout, fieldnames=result)
                writer.writeheader()
            writer.writerow(result)
            passed &= result["match"]
    if writer is None:
        parser.error("No pairs to compare")
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
