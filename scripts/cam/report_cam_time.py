import math
import re
import sys
from pathlib import Path


WORDS = re.compile(r"([A-Z])([+-]?(?:\d+(?:\.\d*)?|\.\d+))")
COMMENTS = re.compile(r"\([^)]*\)|;.*")
MOTIONS = {0, 1, 2, 3, 81, 82, 83}


def drilling_minutes(code, words, initial_z, return_mode, feed, rapid_rate):
    retract = words["R"]
    bottom = words["Z"]
    depth = retract - bottom
    final_z = max(initial_z, retract) if return_mode == 98 else retract
    feed_distance = depth
    rapid_distance = abs(initial_z - retract) + final_z - bottom
    if code == 83:
        peck = words["Q"]
        reentry_clearance = words.get("D", 0.254)
        for level in range(1, math.ceil(depth / peck - 1e-9)):
            peck_depth = level * peck
            reentry = min(peck_depth, reentry_clearance)
            feed_distance += reentry
            rapid_distance += 2 * peck_depth - reentry
    dwell = words.get("P", 0) / 60 if code == 82 else 0
    return feed_distance / feed + rapid_distance / rapid_rate + dwell, final_z


def motion_minutes(path, rapid_rate):
    position = {}
    feed = None
    return_mode = 98
    minutes = 0
    with path.open(encoding="utf-8") as source:
        for line in source:
            if not line.strip() or line.lstrip().startswith(("(", ";")):
                continue
            tokens = WORDS.findall(COMMENTS.sub("", line))
            words = {key: float(value) for key, value in tokens if key != "G"}
            commands = [float(value) for key, value in tokens if key == "G"]
            feed = words.get("F", feed)
            for command in commands:
                if command in (98, 99):
                    return_mode = command
            code = next((command for command in commands if command in MOTIONS), None)
            if code is None:
                if 4 in commands:
                    minutes += words.get("P", 0) / 60
                continue

            if code in (81, 82, 83):
                # The LinuxCNC post writes complete cycles. GRBL emits G0/G1 moves.
                xy = {axis: words[axis] for axis in "XY" if axis in words}
                minutes += math.hypot(*(value - position.get(axis, value)
                                        for axis, value in xy.items())) / rapid_rate
                cycle, final_z = drilling_minutes(code, words, position["Z"], return_mode, feed, rapid_rate)
                minutes += cycle
                position.update(xy, Z=final_z)
                continue

            target = {axis: words[axis] for axis in "XYZ" if axis in words}
            # The starting machine position is unknown until a coordinate appears.
            deltas = {axis: value - position.get(axis, value) for axis, value in target.items()}
            distance = math.hypot(*deltas.values())
            if code in (2, 3):
                x, y = position["X"], position["Y"]
                i, j = words.get("I", 0), words.get("J", 0)
                start = math.atan2(-j, -i)
                end = math.atan2(target.get("Y", y) - y - j, target.get("X", x) - x - i)
                sweep = (start - end if code == 2 else end - start) % math.tau
                distance = math.hypot(math.hypot(i, j) * (sweep or math.tau), deltas.get("Z", 0))
            if distance:
                minutes += distance / (rapid_rate if code == 0 else feed)
            position.update(target)
    return minutes


def main():
    directory = Path(sys.argv[1])
    try:
        rapid_rate = float(sys.argv[2])
    except ValueError:
        sys.exit("RAPID_MM_MIN must be a positive finite rate in mm/min.")
    if not math.isfinite(rapid_rate) or rapid_rate <= 0:
        sys.exit("RAPID_MM_MIN must be a positive finite rate in mm/min.")
    if not directory.is_dir():
        sys.exit(f"CAM output directory not found: {directory}")

    programs = sorted(
        path for path in directory.iterdir()
        if path.suffix.lower() == ".nc" and path.is_file()
    )
    if not programs:
        sys.exit(f"No NC programs found in {directory}.")

    rows = [(path.name, motion_minutes(path, rapid_rate) / 60) for path in programs]
    lines = [
        f"Estimated machining time (rapid rate {rapid_rate:g} mm/min)",
        f"  {'Operation (NC file)':<42} {'Hours':>8}",
        *(f"  {name:<42} {hours:8.3f} h" for name, hours in rows),
        f"  {'Total':<42} {math.fsum(hours for _, hours in rows):8.3f} h",
        "Uses programmed feeds. Acceleration, initial positioning, tool changes and re-fixturing are excluded.",
    ]
    report = "\n".join(lines) + "\n"
    report_path = directory / "machining-time.txt"
    report_path.write_text(report, encoding="utf-8")
    print(f"\n{report}", end="")
    print(f"Saved machining time report to {report_path}")


if __name__ == "__main__":
    main()
