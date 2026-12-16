"""Generate synthetic KCL edit pairs for the local research model.

The held-out split uses prompt wordings absent from training. Generated files are
kept outside Git; this script and its fixed seeds make the corpus reproducible.
"""

import argparse
import json
import random
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SYSTEM_PROMPT = (ROOT / "src/lib/localKclEditTrainingPrompt.txt").read_text().strip()

TRAIN_PROMPTS = {
    "extrude": [
        "Extrude the selected profile {amount}",
        "Pull this profile out by {amount}",
        "Make this region {amount} deep",
        "Turn this 2D profile into a solid {amount} tall",
        "Extrude this sketch {amount}",
        "Give the selected region an extrusion of {amount}",
        "Create a {amount} extrusion from this profile",
    ],
    "shell": [
        "Hollow this part with {amount} walls",
        "Shell the selected solid to {amount} thickness",
        "Remove the selected face and keep a {amount} wall",
        "Make this a hollow housing with {amount} walls",
        "Shell this body with {amount} wall thickness",
        "Hollow the selected body to {amount}",
    ],
    "fillet": [
        "Round this edge to a {amount} radius",
        "Round these edges by {amount}",
        "Fillet the selected edge by {amount}",
        "Fillet these selected edges with radius {amount}",
        "Add a {amount} fillet to this edge",
        "Put a {amount} round on this edge",
        "Soften this selected edge with a {amount} radius",
        "Round over the highlighted edge by {amount}",
    ],
}

TEST_PROMPTS = {
    "extrude": [
        "Raise the selected profile into a {amount} solid",
        "Give this sketch {amount} of height",
    ],
    "shell": [
        "Open the selected face and leave {amount} walls",
        "Create a shell with {amount} walls around this body",
    ],
    "fillet": [
        "Make the chosen edge smoothly rounded at {amount}",
        "Apply a {amount} radius to this boundary",
        "Give these edges a {amount} round",
    ],
}

UNSUPPORTED_PROMPTS = [
    "Paint this part blue",
    "What is a fillet?",
    "Bevel the selected edge by 2 mm",
    "Drill a 2 mm hole",
    "Measure this face",
    "Move the selected body by 3 mm",
    "Round this edge",
    "Hollow this part",
    "How would a 2 mm fillet look?",
    "Extrude by 3 mm and then shell by 1 mm",
]

VARIABLES = [
    "sketch001", "profileA", "circleSketch", "drawing", "plateSketch",
    "region001", "profileRegion", "disk", "ringRegion", "plateRegion",
    "extrude001", "bodyA", "tubeSolid", "housing", "bracketBlank",
    "fillet001", "shell001", "solid2", "partBody", "outerShape",
]


def program(rng: random.Random, unit: str, kind: str) -> tuple[str, str, str]:
    sketch_name = rng.choice(VARIABLES[:5])
    region_name = rng.choice(VARIABLES[5:10])
    body_name = rng.choice(VARIABLES[10:])
    if kind in ("shell", "fillet") and rng.random() < 0.25:
        body_name = f"{kind}001"
    size = rng.choice([8, 10, 12, 15, 20, 25, 30])
    if rng.random() < 0.4:
        sketch = (
            f"{sketch_name} = sketch(on = XY) {{\n"
            f"  line1 = line(start = [var -{size}{unit}, var -6{unit}], end = [var -{size}{unit}, var 6{unit}])\n"
            f"  line2 = line(start = [var -{size}{unit}, var 6{unit}], end = [var {size}{unit}, var 6{unit}])\n"
            "  coincident([line1.end, line2.start])\n"
            f"  line3 = line(start = [var {size}{unit}, var 6{unit}], end = [var {size}{unit}, var -6{unit}])\n"
            "  coincident([line2.end, line3.start])\n"
            f"  line4 = line(start = [var {size}{unit}, var -6{unit}], end = [var -{size}{unit}, var -6{unit}])\n"
            "  coincident([line3.end, line4.start])\n"
            "}"
        )
        region = f"{region_name} = region(segments = [{sketch_name}.line1, {sketch_name}.line2])"
    else:
        sketch = (
            f"{sketch_name} = sketch(on = XY) {{\n"
            f"  circle1 = circle(start = [var {size}{unit}, var 0{unit}], "
            f"center = [var 0{unit}, var 0{unit}])\n"
            "}"
        )
        region = f"{region_name} = region(segments = [{sketch_name}.circle1])"
    code = f"@settings(kclVersion = 3.0, defaultLengthUnit = {unit})\n{sketch}\n{region}"
    if kind != "extrude":
        code += f"\n{body_name} = extrude({region_name}, length = 30{unit})"
    elif rng.random() < 0.25:
        code += (
            f"\npriorRegion = {region.split(' = ', 1)[1]}"
            f"\nextrude001 = extrude(priorRegion, length = 30{unit})"
        )
    return code, region_name, body_name


def next_feature_name(code: str, operation: str) -> str:
    declared = {line.split(" = ", 1)[0] for line in code.splitlines() if " = " in line}
    index = 1
    while f"{operation}{index:03d}" in declared:
        index += 1
    return f"{operation}{index:03d}"


def sample(rng: random.Random, kind: str, test: bool) -> dict:
    unit = rng.choice(["mm", "cm", "in"])
    code, region_name, body_name = program(rng, unit, kind)
    amount = f"{rng.choice([0.5, 1, 1.5, 2, 2.25, 3, 4, 5, 8, 12, 20])}{unit}"
    if kind == "unsupported":
        selection = rng.choice(
            [
                f"Selected Profile: {region_name}",
                f"Selected Body: {body_name}",
                f"Selected Body: {body_name}; Selected Face: faceId({body_name}, index = 2)",
                "None",
            ]
        )
        request = rng.choice(UNSUPPORTED_PROMPTS)
        append = ""
    else:
        wording = TEST_PROMPTS if test else TRAIN_PROMPTS
        request = rng.choice(wording[kind]).format(amount=amount)
        if kind == "extrude":
            selection = f"Selected Profile: {region_name}"
            name = next_feature_name(code, kind)
            append = f"{name} = extrude({region_name}, length = {amount})"
        elif kind == "shell":
            face_index = rng.randint(0, 5)
            face = f"faceId({body_name}, index = {face_index})"
            selection = f"Selected Body: {body_name}; Selected Face: {face}"
            name = next_feature_name(code, kind)
            append = f"{name} = shell({body_name}, faces = [{face}], thickness = {amount})"
        else:
            first, second = rng.sample(range(6), 2)
            edge = (
                f"{{ sideFaces = [faceId({body_name}, index = {first}), "
                f"faceId({body_name}, index = {second})] }}"
            )
            selection = f"Selected Body: {body_name}; Selected Edge: {edge}"
            name = next_feature_name(code, kind)
            append = f"{name} = fillet({body_name}, edges = [{edge}], radius = {amount})"
    user_prompt = f"CURRENT KCL:\n{code}\n\nSELECTION:\n{selection}\n\nREQUEST:\n{request}"
    return {
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": user_prompt},
            {"role": "assistant", "content": json.dumps({"append": append})},
        ]
    }


def write_split(path: Path, seed: int, n: int, test: bool) -> None:
    rng = random.Random(seed)
    kinds = ["extrude", "shell", "fillet", "unsupported"]
    with path.open("w") as output:
        for index in range(n):
            kind = kinds[index % len(kinds)]
            output.write(json.dumps(sample(rng, kind, test)) + "\n")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    write_split(args.out / "train.jsonl", 49327, 1600, False)
    write_split(args.out / "valid.jsonl", 10202, 160, False)
    write_split(args.out / "test.jsonl", 66216, 160, True)


if __name__ == "__main__":
    main()
