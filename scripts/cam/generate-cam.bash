#!/usr/bin/env bash
set -euo pipefail

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
rapid_rate=${RAPID_MM_MIN:-3000}

report_cam_time() {
  python3 "$script_dir/report_cam_time.py" "$1" "$rapid_rate"
}

if [[ ${1:-} == --report ]] && (( $# == 2 )); then
  report_cam_time "$2"
  exit 0
fi

case ${1:-} in
  --archive-pocket) expected_args=4 ;;
  --list-archive-faces) expected_args=2 ;;
  --staged-enclosure) expected_args=5 ;;
  *) expected_args=6 ;;
esac
if (( $# != expected_args )) || [[ ${1:-} == --report ]]; then
  cat >&2 <<'USAGE'
Usage: bash generate-cam.bash STEP OUTPUT_DIR STOCK_TOP STOCK_SIDE STOCK_BOTTOM DRILL_BREAKTHROUGH
       bash generate-cam.bash --report-pocket MODEL.3dm FEATURE_REPORT FACE_PROVENANCE FACE_ID OUTPUT_DIR
       bash generate-cam.bash --archive-pocket MODEL.3dm FACE_UUID OUTPUT_DIR
       bash generate-cam.bash --list-archive-faces MODEL.3dm
       bash generate-cam.bash --staged-enclosure MODEL.3dm MATCHED.step OUTPUT_DIR DRILL_BREAKTHROUGH
       bash generate-cam.bash --report OUTPUT_DIR

Face ID and UUID modes cut one +Z pocket floor from stock already faced to the model top.
Use a single-solid enclosure STEP with its main cavity opening along +Z.
Stock side is the allowance per XY side. All dimensions are in millimeters.
The breakthrough is additional tool travel beyond the exit of each through hole.
Set CAM_PLAN_ONLY=1 to write the geometry plan without generating G-code.
Set FINISH_DIAMETER_MM and FINISH_STEPDOWN_MM to change the top finishing
cutter diameter (default: 3.175) and maximum Z stepdown (default: 0.75).
Set FINISH_STEPOVER_PERCENT to change the top finishing pass spacing
as a percentage of cutter diameter (default: 35).
Set ROUGH_STEPOVER_PERCENT for top roughing (default: 35).
Set FINISH_PARTS to split GRBL top finishing at existing clearance moves
(default: 4). Use 1 for a single file.
Set ROUGH_STEPDOWN_MM (default: 1), SIDE_STEPDOWN_MM (default: 0.5), or
PROFILE_STEPDOWN_MM (default: 1) to change other milling pass depths.
Set DRILL_PECK_MM (default: 1) to change drill peck depth. The drill diameter
is taken from each modeled hole.
Set CAM_JOBS to limit concurrent CAM operations (default: 3, or 1 with a custom macro).
Set RAPID_MM_MIN to change the runtime estimate's rapid rate (default: 3000).
The operation-hours report is printed and saved as machining-time.txt in OUTPUT_DIR.
Set FREECAD and CAM_MACRO to override the FreeCAD and macro paths.
USAGE
  exit 2
fi

mode=$1
case $mode in
  --report-pocket)
    part=$2
    feature_report=$3
    face_provenance=$4
    report_face_id=$5
    out=$6
    ;;
  --archive-pocket)
    part=$2
    archive_face_id=$3
    out=$4
    ;;
  --list-archive-faces)
    part=$2
    ;;
  --staged-enclosure)
    part=$2
    enclosure_step=$3
    out=$4
    breakthrough=$5
    stock_top=0
    stock_side=0
    stock_bottom=0
    [[ -r $enclosure_step ]] || { printf '%s\n' "Matched STEP unavailable: $enclosure_step" >&2; exit 1; }
    ;;
  *)
    part=$1
    out=$2
    stock_top=$3
    stock_side=$4
    stock_bottom=$5
    breakthrough=$6
    ;;
esac
freecad=${FREECAD:-"$script_dir/../../../FreeCAD/build/cam/bin/FreeCADCmd"}
if [[ -z ${FREECAD:-} && ! -x $freecad ]]; then
  freecad=$(command -v FreeCADCmd || command -v freecadcmd || true)
fi
macro=${CAM_MACRO:-"$script_dir/step_to_profile.FCMacro"}

die() { printf '%s\n' "$*" >&2; exit 1; }

[[ -x $freecad ]] || die "FreeCAD executable unavailable: $freecad"
[[ -r $macro ]] || die "Macro unavailable: $macro"
[[ -r $part ]] || die "Model file unavailable: $part"
if [[ $mode == --list-archive-faces ]]; then
  [[ ${part,,} == *.3dm ]] || die "Listing archive face UUIDs requires a 3DM file."
  exec "$freecad" -c "$macro" -- "$part" --list-faces --z-datum step </dev/null
fi
command -v python3 >/dev/null || die "python3 is required to read the geometry plan."

face_args=()
if [[ $mode == --report-pocket ]]; then
  [[ $report_face_id =~ ^[1-9][0-9]*$ ]] || die "The report face ID must be a positive integer."
  [[ -r $feature_report ]] || die "Feature report unavailable: $feature_report"
  [[ -r $face_provenance ]] || die "Face provenance unavailable: $face_provenance"
  face_args=(--report-pocket-face "$report_face_id" --feature-report "$feature_report" --face-provenance "$face_provenance")
  face_program="01-report-pocket-face-$report_face_id"
  face_log=report-pocket.log
elif [[ $mode == --archive-pocket ]]; then
  [[ $archive_face_id =~ ^[[:xdigit:]]{8}-[[:xdigit:]]{4}-[[:xdigit:]]{4}-[[:xdigit:]]{4}-[[:xdigit:]]{12}$ ]] ||
    die "The archive face ID must be a UUID."
  face_args=(--archive-pocket-face "$archive_face_id")
  face_program="01-archive-pocket-face-$archive_face_id"
  face_log=archive-pocket.log
fi
if (( ${#face_args[@]} )); then
  [[ ${CAM_PLAN_ONLY:-0} != 1 ]] || die "Face-based CAM generates a pocket program."
  stock_top=0
  stock_side=0
  stock_bottom=0
  breakthrough=0
fi

profile_web=${PROFILE_WEB_MM:-0.5}
profile_overlap=${PROFILE_OVERLAP_MM:-0.1}
finish_parts=${FINISH_PARTS:-4}
default_cam_jobs=3
if [[ $macro != "$script_dir/step_to_profile.FCMacro" ]]; then
  default_cam_jobs=1
fi
cam_jobs=${CAM_JOBS:-$default_cam_jobs}
for mm in "$stock_top" "$stock_side" "$stock_bottom" "$breakthrough" "$profile_web" "$profile_overlap"; do
  [[ $mm =~ ^([0-9]+([.][0-9]+)?|[.][0-9]+)$ ]] || die "Expected a nonnegative millimeter value: $mm"
done
if [[ ${CAM_PLAN_ONLY:-0} != 1 ]]; then
  [[ $rapid_rate =~ ^([0-9]+([.][0-9]+)?|[.][0-9]+)$ ]] &&
    awk -v rate="$rapid_rate" 'BEGIN { exit !(rate > 0) }' ||
    die "RAPID_MM_MIN must be a positive rate in mm/min."
  [[ $cam_jobs =~ ^[1-9][0-9]*$ ]] || die "CAM_JOBS must be a positive integer."
  [[ $finish_parts =~ ^[1-9][0-9]*$ ]] || die "FINISH_PARTS must be a positive integer."
fi

mkdir -- "$out"
scratch=$(mktemp -d "${TMPDIR:-/tmp}/zds-cam.XXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
launcher=("$freecad")
if [[ $freecad == *.AppImage && ${APPIMAGE_EXTRACT_AND_RUN:-0} == 1 ]]; then
  if [[ ${CAM_PLAN_ONLY:-0} != 1 ]]; then
    appimage=$(realpath -- "$freecad")
    (cd -- "$scratch" && "$appimage" --appimage-extract) >"$out/launcher.log" 2>&1 ||
      die "Could not unpack the CAM executable. See $out/launcher.log."
    launcher=(env "APPIMAGE=$appimage" "APPDIR=$scratch/squashfs-root" "$scratch/squashfs-root/AppRun")
  else
    launcher+=(--appimage-extract-and-run)
  fi
fi

# Example cutter and cutting settings. Override them for the tools and stock in use.
rough_diameter=${ROUGH_DIAMETER_MM:-6.35}
rough_stepdown=${ROUGH_STEPDOWN_MM:-1}
rough_stepover=${ROUGH_STEPOVER_PERCENT:-35}
finish_diameter=${FINISH_DIAMETER_MM:-3.175}
finish_stepdown=${FINISH_STEPDOWN_MM:-0.75}
finish_stepover=${FINISH_STEPOVER_PERCENT:-35}
side_diameter=${SIDE_DIAMETER_MM:-2}
side_stepdown=${SIDE_STEPDOWN_MM:-0.5}
profile_stepdown=${PROFILE_STEPDOWN_MM:-1}
mill_rpm=${MILL_RPM:-10000}
mill_feed=${MILL_FEED:-300}
mill_plunge=${MILL_PLUNGE:-90}
drill_rpm=${DRILL_RPM:-10000}
drill_feed=${DRILL_FEED:-90}
drill_peck=${DRILL_PECK_MM:-1}
safe_height=${SAFE_HEIGHT_MM:-3}
clearance=${CLEARANCE_MM:-5}
post=${POST:-grbl}

run_freecad() {
  local log=$1
  shift
  "${launcher[@]}" -c "$macro" -- "$part" "$@" </dev/null >"$log" 2>&1 || {
    tail -n 25 "$log" >&2
    die "FreeCAD failed. See $log."
  }
}

if [[ $mode == --staged-enclosure ]]; then
  [[ ${CAM_PLAN_ONLY:-0} != 1 ]] || die "Staged enclosure mode generates NC programs."
  run_freecad "$out/staged-enclosure.log" "$out" --enclosure-step "$enclosure_step" \
    --rough-diameter "$rough_diameter" --rough-stepdown "$rough_stepdown" \
    --rough-stepover "$rough_stepover" --rough-tolerance 0.15 \
    --rough-allowance "${ROUGH_RADIAL_ALLOWANCE_MM:-0.2}" \
    --axial-allowance "${ROUGH_AXIAL_ALLOWANCE_MM:-0.2}" \
    --diameter "$finish_diameter" --stepdown "$finish_stepdown" \
    --feed "$mill_feed" --plunge "$mill_plunge" --rpm "$mill_rpm" \
    --drill-peck "$drill_peck" --drill-breakthrough "$breakthrough" \
    --safe-height "$safe_height" --clearance "$clearance" --post "$post"
  report_cam_time "$out"
  exit 0
fi

if (( ${#face_args[@]} )); then
  program="$out/$face_program.nc"
  log="$out/$face_log"
  run_freecad "$log" "$program" --z-datum step \
    "${face_args[@]}" --stock-top "$stock_top" --stock-side "$stock_side" \
    --stock-bottom "$stock_bottom" --diameter "$finish_diameter" --stepdown "$finish_stepdown" \
    --feed "$mill_feed" --plunge "$mill_plunge" --rpm "$mill_rpm" \
    --safe-height "$safe_height" --clearance "$clearance" --post "$post"
  [[ -s $program ]] || die "No CAM program was generated. See $log."
  {
    printf '%s\n' "Pocket CAM" "Source archive  ${part##*/}"
    sed -n '/ resolved to Face[0-9]/p; /^Pocket_Face[0-9]/p' "$log"
    printf '%s\n' "End mill  $finish_diameter mm" "Maximum stepdown  $finish_stepdown mm" \
      "Cutting feed  $mill_feed mm/min" "Plunge feed  $mill_plunge mm/min" \
      "Spindle speed  $mill_rpm rpm" "Postprocessor  $post"
  } >"$out/cam-report.txt"
  printf 'Generated %s\n' "$program"
  report_cam_time "$out"
  exit 0
fi

cam_commands=()
queue_cam() {
  local stage=$1
  shift
  local command_file="$scratch/$stage.args"
  printf '%s\0' "${launcher[@]}" -c "$macro" -- "$part" "$out/$stage.nc" --z-datum step \
    --safe-height "$safe_height" --clearance "$clearance" --post "$post" "$@" >"$command_file"
  cam_commands+=("$command_file")
}

plan="$out/geometry-plan.json"
run_freecad "$out/discovery.log" "$plan" --discover-enclosure \
  --plan-rough-diameter "$rough_diameter" --plan-finish-diameter "$finish_diameter"
[[ -s $plan ]] || die "FreeCAD produced no geometry plan. See $out/discovery.log."
printf 'Geometry plan: %s\n' "$plan"
if [[ ${CAM_PLAN_ONLY:-0} == 1 ]]; then
  exit 0
fi

# Convert the plan to tab-delimited records without evaluating model-derived strings as shell code.
python3 - "$plan" "$profile_web" "$profile_overlap" "$stock_side" "$stock_bottom" "$breakthrough" >"$out/setup-operations.tsv" <<'PY'
import json
import sys
from collections import defaultdict

plan_path, web, overlap, stock_side, stock_bottom, breakthrough = sys.argv[1:]
with open(plan_path, encoding="utf-8") as source:
    plan = json.load(source)
web, overlap, stock_side, stock_bottom, breakthrough = map(
    float, (web, overlap, stock_side, stock_bottom, breakthrough)
)
z_min, z_max = plan["bounds_mm"]["z"]
height = z_max - z_min
if not 0 < web < height or not 0 < overlap <= height - web:
    sys.exit("The retaining web and release overlap must fit within the model height.")


def group_holes(holes, setup, extra_stock):
    grouped = defaultdict(list)
    for hole in holes:
        if hole["kind"] == "through":
            if hole["exits_model_envelope"] and breakthrough <= extra_stock:
                sys.exit(f"{setup}: drill breakthrough must exceed the remaining stock allowance.")
            limit = hole["breakthrough_limit_mm"]
            if limit is not None and breakthrough >= limit:
                sys.exit(f"{setup}: drill breakthrough would reach other material at Face{hole['face']}.")
        grouped[hole["kind"], hole["diameter_mm"]].append(hole["face"])
    return [
        (kind, f"{diameter:.9g}", ",".join(f"Face{face}" for face in faces))
        for (kind, diameter), faces in sorted(grouped.items())
    ]


def row(*fields):
    print(*fields, sep="\t")


top_drills = group_holes(plan["top_holes"], "top", stock_bottom)
side_drills = {
    side["name"]: group_holes(side["holes"], side["name"], stock_side)
    for side in plan["side_setups"]
}
bottom_drills = group_holes(plan["underside_holes"], "underside", 0)
for note in plan["notes"]:
    print(note, file=sys.stderr)

rough = plan["selected_floors"]["rough"]
finish = plan["selected_floors"]["finish"]
row("top", f"{height - web:.9g}", f"{web + overlap:.9g}", f"{z_max:g}", f"{z_min:g}",
    f"Face{rough['face']}" if rough else "-", f"Face{finish['face']}" if finish else "-")
for kind, diameter, ids in top_drills:
    row("drill", "top", "-", "0", kind, diameter, ids)
row("profile", "top")
for side in plan["side_setups"]:
    name, axis, angle = side["name"], side["axis"], side["angle"]
    if side["openings"]:
        row("side", name, axis, angle, max(opening["depth_mm"] for opening in side["openings"]))
    for kind, diameter, ids in side_drills[name]:
        row("drill", name, axis, angle, kind, diameter, ids)
if stock_bottom:
    row("face", "underside")
for kind, diameter, ids in bottom_drills:
    row("drill", "underside", "x", 180, kind, diameter, ids)
PY

has_stock() { awk -v allowance="$1" 'BEGIN { exit !(allowance > 0) }'; }
mill=(--feed "$mill_feed" --plunge "$mill_plunge" --rpm "$mill_rpm")
drill=(--feed "$drill_feed" --plunge "$drill_feed" --rpm "$drill_rpm")
top_stock=(--stock-side "$stock_side" --stock-bottom "$stock_bottom")
side_stock=(--stock-top "$stock_side" --stock-side 0 --stock-bottom "$stock_side")
bottom_stock=(--stock-top 0 --stock-side "$stock_side" --stock-bottom 0)

run_drills() {
  local stage=$1 kind=$2 diameter=$3 ids=$4
  shift 4
  local face through=0
  local -a names=() options=()
  IFS=, read -ra names <<<"$ids"
  for face in "${names[@]}"; do options+=(--drill-face "$face"); done
  if [[ $kind == through ]]; then through=$breakthrough; fi
  queue_cam "$stage" "$@" --diameter "$diameter" --stepdown "$drill_peck" \
    --drill-breakthrough "$through" "${drill[@]}" "${options[@]}"
}

# Run each setup explicitly in its own coordinate system.
{
  IFS=$'\t' read -r record profile_depth release_depth top_z bottom_z rough_floor finish_floor
  [[ $record == top ]] || die "The plan has no top setup."
  if has_stock "$stock_top"; then
    queue_cam 01-top-face "${top_stock[@]}" --stock-top "$stock_top" \
      --facing-only --diameter "$rough_diameter" --stepdown 1 "${mill[@]}"
  fi
  if [[ $rough_floor != - ]]; then
    queue_cam 02-top-rough "${top_stock[@]}" --stock-top 0 --rough-to "$rough_floor" \
      --diameter "$rough_diameter" --stepdown "$rough_stepdown" --rough-stepover "$rough_stepover" --rough-tolerance 0.15 "${mill[@]}"
  fi
  if [[ $finish_floor != - ]]; then
    queue_cam 03-top-finish "${top_stock[@]}" --stock-top 0 --rough-to "$finish_floor" \
      --diameter "$finish_diameter" --stepdown "$finish_stepdown" --rough-stepover "$finish_stepover" --rough-tolerance 0.05 \
      --rough-allowance 0 "${mill[@]}"
  fi

  while IFS=$'\t' read -r record setup axis angle value diameter ids; do
    case "$record:$setup" in
      drill:top)
        run_drills "04-top-drill-${value}-${diameter}mm" "$value" "$diameter" "$ids" \
          "${top_stock[@]}" --stock-top 0
        ;;
      profile:top)
        queue_cam 06-top-profile "${top_stock[@]}" --stock-top 0 --diameter "$rough_diameter" \
          --stepdown "$profile_stepdown" --depth "$profile_depth" "${mill[@]}"
        ;;
      side:*)
        queue_cam "07-$setup-openings" "--rotate-$axis=$angle" "${side_stock[@]}" \
          --rough-depth "$value" --rough-allowance 0 --diameter "$side_diameter" \
          --stepdown "$side_stepdown" --rough-stepover 30 --rough-tolerance 0.05 "${mill[@]}"
        ;;
      face:underside)
        queue_cam 08-bottom-face --rotate-x=180 --stock-top "$stock_bottom" --stock-side "$stock_side" \
          --stock-bottom 0 --facing-only --diameter "$rough_diameter" --stepdown 1 "${mill[@]}"
        ;;
      drill:underside)
        run_drills "08-underside-drill-${value}-${diameter}mm" "$value" "$diameter" "$ids" \
          --rotate-x=180 "${bottom_stock[@]}"
        ;;
      drill:*)
        run_drills "07-$setup-drill-${value}-${diameter}mm" "$value" "$diameter" "$ids" \
          "--rotate-$axis=$angle" "${side_stock[@]}"
        ;;
    esac
  done
} <"$out/setup-operations.tsv"

queue_cam 09-bottom-release --rotate-x=180 "${bottom_stock[@]}" \
  --diameter "$rough_diameter" --stepdown 0.5 --depth "$release_depth" "${mill[@]}"

# Each program uses the same STEP and its own setup. The controller still runs
# the generated files in their numbered order.
python3 - "$cam_jobs" "$out" "${cam_commands[@]}" <<'PY'
from collections import deque
from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
import subprocess
import sys
from threading import Event


output_dir = Path(sys.argv[2])
commands = [Path(name) for name in sys.argv[3:]]
failed = Event()


def generate(command_file):
    if failed.is_set():
        return None
    stage = command_file.stem
    log_path = output_dir / f"{stage}.log"
    program_path = output_dir / f"{stage}.nc"
    print(f"Generating {program_path.name}", flush=True)
    args = command_file.read_bytes().split(b"\0")[:-1]
    try:
        with log_path.open("wb") as log:
            subprocess.run([os.fsdecode(arg) for arg in args], stdin=subprocess.DEVNULL,
                           stdout=log, stderr=subprocess.STDOUT, check=True)
        if not program_path.is_file() or not program_path.stat().st_size:
            raise RuntimeError("No G-code was generated.")
    except (subprocess.CalledProcessError, OSError, RuntimeError) as error:
        failed.set()
        detail = (f"CAM exited with status {error.returncode}."
                  if isinstance(error, subprocess.CalledProcessError) else str(error))
        return stage, log_path, detail
    return None


with ThreadPoolExecutor(max_workers=min(int(sys.argv[1]), len(commands))) as pool:
    failures = [failure for failure in pool.map(generate, commands) if failure is not None]
for stage, log_path, detail in failures:
    if log_path.is_file():
        with log_path.open(encoding="utf-8", errors="replace") as log:
            sys.stderr.writelines(deque(log, maxlen=25))
    print(f"CAM generation failed for {stage}. See {log_path}. {detail}", file=sys.stderr)
sys.exit(bool(failures))
PY

if [[ $post == grbl && $finish_parts != 1 && -f $out/03-top-finish.nc ]]; then
  python3 "$script_dir/split_top_finish.py" "$out/03-top-finish.nc" "$out" \
    "$finish_parts" --replace-original
fi

printf '%s\n' "Generated CAM programs in $out." \
  "Top: STEP coordinates, finished top Z$top_z and underside Z$bottom_z." \
  "Side orientations are recorded in geometry-plan.json as machine X, Y, Z in STEP coordinates." \
  "Underside: machine coordinates are (STEP X, -STEP Y, -STEP Z)." \
  "Verify work offsets, cutter reach, and fixture clearance in simulation before running."

report_cam_time "$out"
