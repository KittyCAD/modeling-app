"""Split a generated GRBL top finish at its existing clearance moves."""

import argparse
from pathlib import Path
import re
import sys
from tempfile import TemporaryDirectory


NUMBER = r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)"
RETRACT = re.compile(rf"G0 Z({NUMBER})")
POSITION = re.compile(rf"G0 X{NUMBER} Y{NUMBER} Z({NUMBER})")
PLUNGE = re.compile(rf"G1 X{NUMBER} Y{NUMBER} Z({NUMBER}) F({NUMBER})")
MOTION = re.compile(rf"G[0-3](?: [XYZIJKRF]{NUMBER})+")
BEGIN_ADAPTIVE = "(Begin operation: Adaptive)"
END_ADAPTIVE = "(Finish operation: Adaptive)"


def is_command(line):
    return line and not line.startswith("(")


def split_program(lines, requested_parts):
    stripped = [line.strip() for line in lines]
    if "(Post Processor: grbl_post)" not in stripped[:5]:
        raise ValueError("the program does not use the expected GRBL post")
    if stripped.count(BEGIN_ADAPTIVE) != 1 or stripped.count(END_ADAPTIVE) != 1:
        raise ValueError("expected one adaptive operation")
    begin, end = stripped.index(BEGIN_ADAPTIVE), stripped.index(END_ADAPTIVE)
    start = next((i for i in range(begin + 1, end) if is_command(stripped[i])), None)
    if start is None:
        raise ValueError("the adaptive operation contains no motion")
    header = [line for line in stripped[:start] if is_command(line)]
    if len(header) != 4 or header[:3] != ["G17 G90", "G21", "G54"] or not re.fullmatch(rf"M3 S{NUMBER}", header[3]):
        raise ValueError("expected the generated millimeter, absolute, G54 preamble")
    footer = [line for line in stripped[end + 1:] if is_command(line)]
    if footer != ["M5", "G17 G90", "M2"]:
        raise ValueError("expected the generated spindle stop and program end")
    clearance = RETRACT.fullmatch(stripped[start])
    last_move = next(line for line in reversed(stripped[start:end]) if is_command(line))
    if clearance is None or last_move != stripped[start]:
        raise ValueError("the operation must start and finish at the same clearance plane")
    if any(is_command(line) and not MOTION.fullmatch(line) for line in stripped[start:end]):
        raise ValueError("the operation uses an unexpected motion or modal command")

    clearance_z = float(clearance[1])
    starts = []
    for index in range(start + 1, end - 3):
        if stripped[index] != stripped[start]:
            continue
        position = POSITION.fullmatch(stripped[index + 1])
        plunge = PLUNGE.fullmatch(stripped[index + 2])
        if (position and plunge and float(position[1]) == clearance_z
                and float(plunge[1]) < clearance_z and float(plunge[2]) > 0
                and stripped[index + 3].startswith("(Adaptive - depth:")):
            # End the previous program after the original retract. The next
            # program repeats it before the original XY move and explicit plunge.
            starts.append(index + 1)

    part_count = min(requested_parts, len(starts) + 1)
    if part_count < 2:
        raise ValueError("no verified clearance and re-entry points were found")
    cuts = [start]
    minimum_index = 0
    for part in range(1, part_count):
        target = start + (end - start) * part / part_count
        limit = len(starts) - (part_count - part) + 1
        closest = min(range(minimum_index, limit), key=lambda i: abs(starts[i] - target))
        cuts.append(starts[closest])
        minimum_index = closest + 1
    cuts.append(end)

    for part, (first, last) in enumerate(zip(cuts, cuts[1:]), 1):
        yield [
            *lines[:start],
            f"(Top finishing part {part} of {part_count})\n",
            "G94\n",
            *([lines[start]] if part > 1 else []),
            *lines[first:last],
            *lines[end:],
        ]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("program", type=Path)
    parser.add_argument("output_directory", type=Path)
    parser.add_argument("parts", type=int)
    parser.add_argument("--replace-original", action="store_true")
    args = parser.parse_args()
    if args.parts < 2:
        parser.error("parts must be at least 2")
    if args.replace_original and args.program.resolve().parent != args.output_directory.resolve():
        parser.error("the original must be in the output directory to replace it")

    with args.program.open(encoding="utf-8") as source:
        lines = source.readlines()
    published = []
    try:
        with TemporaryDirectory(dir=args.output_directory) as scratch:
            staged = []
            for part, contents in enumerate(split_program(lines, args.parts), 1):
                name = f"{args.program.stem}-{part:02d}.nc"
                path = Path(scratch) / name
                with path.open("w", encoding="utf-8") as output:
                    output.writelines(contents)
                staged.append(path)
            for path in staged:
                destination = args.output_directory / path.name
                destination.hardlink_to(path)
                published.append(destination)
        if args.replace_original:
            args.program.unlink()
    except ValueError as error:
        if args.replace_original:
            print(f"Top finishing kept as one file: {error}", file=sys.stderr)
            return
        parser.exit(1, f"Unable to split top finishing: {error}\n")
    except OSError:
        for path in published:
            path.unlink(missing_ok=True)
        raise
    print(f"Top finishing split into {len(published)} numbered NC files.")


if __name__ == "__main__":
    main()
