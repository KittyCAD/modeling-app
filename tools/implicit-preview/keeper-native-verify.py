"""Independently check the local Engine and Rust offscreen render outputs."""

import argparse
from collections import defaultdict
import json
import math
from pathlib import Path
from statistics import median

from PIL import Image, ImageChops


DIRECTIONS = {
    "top": ([0, 0, 1], [0, 1, 0]),
    "front": ([0, -1, 0], [0, 0, 1]),
    "right": ([1, 0, 0], [0, 0, 1]),
    "isometric": ([1, -1, 1], [0, 0, 1]),
}


def dot(a, b):
    return sum(x * y for x, y in zip(a, b))


def unit(v):
    norm = math.sqrt(dot(v, v))
    return [x / norm for x in v]


def cross(a, b):
    return [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]


def frame(row, view):
    back, requested_up = DIRECTIONS[view]
    back = unit(back)
    right = unit(cross(requested_up, back))
    up = cross(back, right)
    lo, hi = row["bounds"]
    center = [(a + b) / 2 for a, b in zip(lo, hi)]
    extent = [b - a for a, b in zip(lo, hi)]
    span = max(
        dot(extent, [abs(v) for v in right]), dot(extent, [abs(v) for v in up])
    )
    return dict(center=center, right=right, up=up, back=back, span=span + 2 * row["padding"])


def verify_frame(actual, expected):
    for key, value in expected.items():
        want = value if isinstance(value, list) else [value]
        got = actual[key] if isinstance(value, list) else [actual[key]]
        if len(got) != len(want) or any(
            not math.isclose(g, w, abs_tol=1e-4) for g, w in zip(got, want)
        ):
            raise ValueError(f"Camera differs for {key}: {got} vs {want}")


class Screenshot:
    def __init__(self, path, camera, resolution, mode):
        with Image.open(path) as im:
            self.image = im.convert("RGB")
        self.name = path.name
        self.camera = camera
        self.size = resolution
        if self.image.size != (resolution, resolution):
            raise ValueError(f"Wrong view dimensions: {path} {self.image.size}")

        corners = [
            self.image.getpixel((x, y))
            for x in (0, resolution - 1)
            for y in (0, resolution - 1)
        ]
        background = [median(values) for values in zip(*corners)]
        threshold = 10 if mode == "native" else 16
        light_far = [
            max(abs(value - bg) for value, bg in zip(pixel, background)) > threshold
            for pixel in self.image.get_flattened_data()
        ]
        self.mask = Image.new("L", self.image.size)
        self.mask.putdata([255 if v else 0 for v in light_far])
        self.mask = self.mask.convert("1")
        self.foreground_pixels = sum(light_far)
        bbox = self.mask.getbbox()
        if self.foreground_pixels < resolution * resolution * 0.01 or bbox is None:
            raise ValueError(f"Empty or poorly framed screenshot: {path}")
        if min(*bbox[:2], resolution - bbox[2], resolution - bbox[3]) < 1:
            raise ValueError(f"Clipped model or extra scene content at border: {path}")
        if mode == "field" and any(
            r > 200 and g < 50 and b > 180
            for r, g, b in self.image.get_flattened_data()
        ):
            raise ValueError(f"Ray exhaustion diagnostic in {path}")

    def xy(self, point):
        center = self.camera["center"]
        p = [value - origin for value, origin in zip(point, center)]
        span = self.camera["span"]
        return (
            math.floor((0.5 + dot(p, self.camera["right"]) / span) * self.size),
            math.floor((0.5 - dot(p, self.camera["up"]) / span) * self.size),
        )

    def check(self, point, expected, label):
        pixel = self.xy(point)
        foreground = bool(self.mask.getpixel(pixel))
        if foreground != expected:
            rgb = self.image.getpixel(pixel)
            raise ValueError(
                f"Wrong {label} at {point} → {pixel} {rgb} in {self.name}"
            )
        return True


def check_plate(row, images):
    if row.get("holes") is None:
        return {}
    top = images["top"]
    holes = row["holes"]
    top.check((0, 0, 12), True, "top material")
    top.check((0, 27, 12), False, "top exterior")
    visible = 0
    material = 0
    for index in range(holes):
        x = -36 + (index % 10) * 8
        y = -22.5 + (index // 10) * 5
        visible += top.check((x, y, 12), False, "through-bore center")
        material += top.check((x + 2, y, 12), True, "bore wall material")
    changed = row["stage"] in ("warm", "recovery")
    if holes:
        top.check((-34.78, -22.5, 12), not changed, "enlarged first bore")
    if "front" in images:
        for x in [-36, -28, 0, 36]:
            images["front"].check((x, 0, 6), True, "occluding front wall")
            images["front"].check((x, 0, 13), False, "above front wall")
    return {
        "boreCenters": visible,
        "boreNeighbors": material,
        "editedRadius": changed if holes else None,
        "frontWallProbe": "front" in images,
    }


def check_complex(row, images):
    case = row["fixture"]
    top = images["top"]
    front = images["front"]
    if case == "02-tube":
        top.check([0, 0, 6], False, "annular opening")
        top.check([11, 0, 6], True, "annular wall")
        front.check([0, 0, 6], True, "annular side occlusion")
        return {"annularOpeningAndSideOcclusion": True}
    if case == "04-slot":
        top.check([27, 5, 6], False, "slot opening")
        top.check([27, 8, 6], True, "plate at slot edge")
        front.check([27, 5, 6], True, "slotted plate front wall")
        return {"slotOpeningAndSideOcclusion": True}
    if case == "05-rim":
        top.check([7, 0, 6], False, "rounded opening")
        top.check([11, 0, 6], True, "rounded opening exterior material")
        front.check([0, 0, 6], True, "rim plate front wall")
        return {"rimOpeningAndSideOcclusion": True}
    if case in ("05b-angled-bore", "05c-rolling-bore", "05c-stopped-bore"):
        top.check([0, 0, 0], False, "angled through-bore opening")
        top.check([12, 0, 0], True, "angled through-bore near material")
        front.check([0, 0, 0], True, "angled through-bore front wall")
        return {"angledBoreOpeningAndSideOcclusion": True}
    if case == "05c-skew-union":
        top.check([0, 0, 0], True, "skew union central material")
        front.check([25, 0, 43], True, "inclined extension material")
        front.check([25, 0, 0], False, "outside both cylinders")
        return {"skewUnionProbes": True}
    if case == "06-revolve-edge":
        top.check([6, 0, 0], True, "revolved offset section")
        top.check([0, 0, 0], False, "outside offset section")
        return {"revolveProbes": True}
    if case == "06-field-material":
        for x in [4, 18, 32]:
            top.check([x, 4, 0], True, "pattern instance")
        for x in [11, 25]:
            top.check([x, 4, 0], False, "pattern gap")
        if row["mode"] == "field":
            first = top.image.getpixel(top.xy([4, 4, 0]))
            second = top.image.getpixel(top.xy([18, 4, 0]))
            third = top.image.getpixel(top.xy([32, 4, 0]))
            if not (first[0] > first[2] and second[2] > second[0] and third[0] > third[2]):
                raise ValueError(f"Pattern material order differs: {first}, {second}, {third}")
        return {"threeInstancesAndGaps": True}
    return {}


def iou(a, b):
    overlap = ImageChops.logical_and(a.mask, b.mask).histogram()[255]
    union = ImageChops.logical_or(a.mask, b.mask).histogram()[255]
    return overlap / union


def timing(row):
    execution = row["engine"]["executionMs"]
    return {
        "executionMs": execution,
        "snapshotEncodeMs": row["engine"].get("encodeMs"),
        "nativeSolids": row["engine"]["nativeSolids"],
        "imageReceiptMs": row["elapsedMs"],
        "timings": row.get("timings") or row["engine"].get("timings"),
    }


def summarize(directory):
    report = json.loads((directory / "report.json").read_text())
    if report.get("failure"):
        raise ValueError(report["failure"])
    modes = defaultdict(dict)
    checks = {}
    group_stats = defaultdict(list)
    refused = []
    warnings = []
    for row in report["rows"]:
        mode = row["mode"]
        if mode == "field" and row["engine"]["nativeSolids"] != 0:
            raise ValueError(f"Native solid constructed in field mode: {row['filename']}")
        if not row["ok"]:
            if row["images"] or row["stage"] not in ("coverage", "failed-edit"):
                raise ValueError(f"Unexpected failed or stale revision: {row['filename']}")
            refused.append({"filename": row["filename"], "error": row["error"]})
            continue
        if row["stage"] == "execute-only":
            if row["images"] or row["engine"]["bytes"]:
                raise ValueError(f"Unexpected execution-only snapshot {row['filename']}")
            checks[row["filename"]] = {"snapshotSkipped": True, **timing(row)}
            continue

        images = {}
        try:
            for entry in row["images"]:
                camera = frame(row, entry["view"])
                if "frame" in entry:
                    verify_frame(entry["frame"], camera)
                images[entry["view"]] = Screenshot(
                    directory / entry["file"], camera, report["resolution"], mode
                )
        except ValueError as error:
            if row["stage"] != "coverage":
                raise
            warnings.append(str(error))
            continue
        key = (row["fixture"], len(row["views"]), row["stage"], row["pair"])
        modes[key][mode] = (row, images)
        checks[row["filename"]] = {
            "foregroundPixels": {
                view: image.foreground_pixels for view, image in images.items()
            }
        }
        if row["stage"] == "coverage":
            try:
                checks[row["filename"]].update(check_complex(row, images))
            except ValueError as error:
                warnings.append(str(error))
        else:
            checks[row["filename"]].update(check_plate(row, images))
        if len(images) == 4 and row["pair"] in (0, 1):
            size = report["resolution"]
            collage = Image.new("RGB", (2 * size, 2 * size))
            for index, view in enumerate(row["views"]):
                collage.paste(images[view].image, ((index % 2) * size, (index // 2) * size))
            collage.save(directory / f"{row['filename']}-collage.jpg", quality=92)
    for (fixture, views, stage, pair), paired in modes.items():
        if not ("native" in paired and "field" in paired):
            continue
        native, original = paired["native"]
        field, counterpart = paired["field"]
        if (native["sourceSha256"], native["views"], native["bounds"]) != (
            field["sourceSha256"], field["views"], field["bounds"]
        ):
            raise ValueError("Compared different models or views")
        agreement = {view: iou(original[view], counterpart[view]) for view in field["views"]}
        acceptable = all(value >= 0.94 for value in agreement.values())
        if not acceptable:
            message = f"Silhouette disagrees {fixture} {views} {stage} {pair}: {agreement}"
            if stage == "coverage":
                warnings.append(message)
            else:
                raise ValueError(message)
        group_stats[(fixture, views, stage)].append(
            {
                "pair": pair,
                "silhouetteIou": agreement,
                "field": timing(field),
                "native": timing(native),
            }
        )
    cases = []
    for (fixture, views, stage), pairs in group_stats.items():
        cases.append(
            {
                "fixture": fixture,
                "views": views,
                "stage": stage,
                "pairs": pairs,
                "medians": {
                    mode: {
                        metric: median(pair[mode][metric] for pair in pairs)
                        for metric in ["executionMs", "imageReceiptMs"]
                    }
                    for mode in ["native", "field"]
                },
            }
        )
    return {
        "startup": report["startup"],
        "imageChecks": checks,
        "refused": refused,
        "coverageWarnings": warnings,
        "cases": cases,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    result = summarize(args.directory)
    (args.directory / "comparison.json").write_text(json.dumps(result, indent=2) + "\n")
    for case in result["cases"]:
        if case["stage"] == "warm":
            print(
                case["fixture"], case["views"], len(case["pairs"]),
                {
                    mode: round(timings["imageReceiptMs"], 1)
                    for mode, timings in case["medians"].items()
                },
            )
    for warning in result["coverageWarnings"]:
        print(warning)
