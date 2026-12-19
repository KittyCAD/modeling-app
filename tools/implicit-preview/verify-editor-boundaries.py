"""Inspect untessellated Rhino exports from the same native editor scene."""
import argparse
from collections import defaultdict
import json
from pathlib import Path

import numpy as np
import rhino3dm


def point(p):
    return [p.X, p.Y, p.Z]


def check(path, expected):
    model = rhino3dm.File3dm.Read(str(path))
    if model is None:
        raise ValueError(f"Cannot read {path}")
    [body] = [item.Geometry for item in model.Objects if isinstance(item.Geometry, rhino3dm.Brep)]
    if not body.IsSolid or not body.IsManifold:
        raise ValueError("Expected one closed manifold part")
    vertices = np.array([point(vertex.Location) for vertex in body.Vertices])
    bounds = np.array([vertices.min(axis=0), vertices.max(axis=0)])
    if not np.allclose(bounds, [[-40, -25, 0], [40, 25, 12]], atol=1e-5, rtol=0):
        raise ValueError(f"Unexpected plate vertex bounds {bounds}")
    rims = defaultdict(list)
    for edge in body.Edges:
        sample = np.array([point(edge.PointAt(float(t))) for t in np.linspace(edge.Domain.T0, edge.Domain.T1, 17)])
        cap = round(float(sample[0, 2]))
        if cap not in (0, 12) or np.max(np.abs(sample[:, 2] - cap)) > 1e-5:
            continue
        xy = sample[:, :2]
        local = xy - xy.mean(axis=0)
        if np.linalg.svd(local, compute_uv=False)[-1] < 1e-4:
            continue
        lhs = np.column_stack([2 * local, np.ones(len(local))])
        fit, _, _, _ = np.linalg.lstsq(lhs, (local * local).sum(axis=1), rcond=None)
        radial = local - fit[:2]
        radius = float(np.linalg.norm(radial, axis=1).mean())
        if np.max(abs(np.linalg.norm(radial, axis=1) - radius)) > 1e-5:
            raise ValueError("A non-linear cap trim is not circular")
        center = xy.mean(axis=0) + fit[:2]
        i, j = np.rint((center - [-36, -22.5]) / [8, 5]).astype(int)
        if not (0 <= i < 10 and 0 <= j < 10):
            raise ValueError(f"Unexpected rim at {center}")
        planned = [-36 + 8 * i, -22.5 + 5 * j]
        if not np.allclose(center, planned, atol=1e-4, rtol=0):
            raise ValueError(f"Bore misplaced from {planned} to {center}")
        angles = np.unwrap(np.arctan2(radial[:, 1], radial[:, 0]))
        rims[(int(i + 10 * j), cap)].append((radius, abs(float(angles[-1] - angles[0]))))
    requested = {(i, z) for i in range(expected["count"]) for z in (0, 12)}
    if rims.keys() != requested:
        raise ValueError(f"Missing or unexpected rims: {sorted(rims.keys() ^ requested)}")
    errors = []
    for (index, cap), arcs in rims.items():
        desired = 1.45 if index in expected["enlarged"] else 1
        errors.extend(abs(radius - desired) for radius, _ in arcs)
        if abs(sum(angle for _, angle in arcs) - 2 * np.pi) > 1e-4:
            raise ValueError(f"Bore {index} cap {cap} does not have a complete rim")
    if max(errors, default=0) > 1e-4:
        raise ValueError(f"Bore radius error {max(errors)} mm")
    cylinders = sum(face.IsCylinder(1e-5) for face in body.Faces)
    if cylinders < expected["count"]:
        raise ValueError("Missing cylindrical bore faces")
    return {"status": "verified", "bore_count": expected["count"], "enlarged": expected["enlarged"],
            "plate_extent_mm": bounds.tolist(), "cylindrical_faces": cylinders,
            "max_radius_error_mm": max(errors, default=0)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    root = args.directory
    report = json.loads((root / "smoke.json").read_text())
    rows = [("cold", report["cold"]), *[(sample["key"], sample) for sample in report["samples"]]]
    results = {}
    for key, sample in rows:
        try:
            results[key] = check(root / sample["boundary"]["filename"], sample["expected"])
        except (KeyError, ValueError, OSError) as error:
            results[key] = {"status": "unverified", "error": str(error), "boundary": sample["boundary"]}
    (root / "geometry.json").write_text(json.dumps(results, indent=2) + "\n")
    for key, result in results.items():
        print(key, result)
    if any(row["status"] != "verified" for row in results.values()):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
