"""Compare live Lattice selection meshes to their exact Engine field snapshot."""
from __future__ import annotations

import json
from pathlib import Path
import struct
import sys


def linear(channel):
    return channel / 12.92 if channel <= 0.04045 else ((channel + 0.055) / 1.055) ** 2.4


def verify(directory, revision):
    field = json.loads((directory / f"{revision}.field.json").read_text())
    glb = (directory / f"{revision}.glb").read_bytes()
    magic, version, size, json_size = struct.unpack_from("<4s3I", glb)
    assert magic == b"glTF" and version == 2 and size == len(glb)
    doc = json.loads(glb[20:20 + json_size])
    extension = doc["extensions"]["KITTYCAD_boundary_representation"]
    bodies = {body["body"]: body for body in field["bodies"]}
    seen = set()
    bounds_errors = []
    material_errors = []
    for solid in extension["solids"]:
        assert not solid.get("shells")
        body = bodies.pop(solid["extras"]["KITTYCAD"]["uuid"])
        index = solid["mesh"]
        assert index not in seen
        seen.add(index)
        [primitive] = doc["meshes"][index]["primitives"]
        assert primitive.get("extras", {}).get("KITTYCAD", {}).get("faceIndex") is None
        coord = doc["accessors"][primitive["attributes"]["POSITION"]]
        lo, hi = coord["min"], coord["max"]
        bounds = [[lo[0], -hi[2], lo[1]], [hi[0], -lo[2], hi[1]]]
        bounds_errors.extend(
            abs(mm * 1000 - expected)
            for point, expected_point in zip(bounds, body["bounds"])
            for mm, expected in zip(point, expected_point)
        )
        material = body["material"]
        pbr = doc["materials"][primitive["material"]]["pbrMetallicRoughness"]
        rgb = [linear(v) for v in material["baseColor"]]
        material_errors.extend(abs(a - b) for a, b in zip(pbr["baseColorFactor"], rgb + [1]))
        material_errors.append(abs(pbr.get("metallicFactor", 1) - material["metalness"]))
        material_errors.append(abs(pbr.get("roughnessFactor", 1) - material["roughness"]))
    assert not bodies and len(seen) == 54
    max_bounds = max(bounds_errors)
    max_material = max(material_errors)
    assert max_bounds <= 0.021 and max_material < 1e-6, (max_bounds, max_material)
    return {
        "matchedBodyCount": len(seen),
        "faceIds": 0,
        "maxBoundsDeltaMm": max_bounds,
        "maxLinearMaterialDelta": max_material,
        "glbBytes": len(glb),
    }


directory = Path(sys.argv[1])
results = {
    revision: verify(directory, revision)
    for revision in ("initial", "edited")
}
(directory / "glb-geometry-checks.json").write_text(json.dumps(results, indent=2) + "\n")
print(json.dumps(results, indent=2))
