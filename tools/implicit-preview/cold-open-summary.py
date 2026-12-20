"""Summarize the cold-open browser probes without conflating timing clocks."""

import json
import sys
from pathlib import Path
from uuid import UUID


def get_frame(evidence, name, token=None):
    return next(
        (
            frame for frame in evidence["wire"]
            if frame.get("type") == name
            and (token is None or frame.get("token") == token)
        ),
        {},
    )


def elapsed(finish, start):
    return finish - start if finish is not None and start is not None else None


def request_id(frame):
    value = frame.get("requestId")
    if isinstance(value, dict) and value.get("type") == "Buffer":
        return str(UUID(bytes=bytes(value["data"])))
    return value


def summarize(path):
    evidence = json.loads((path / "evidence.json").read_text())
    checkpoint = evidence["checkpoints"].get("cold", {})
    state = checkpoint.get("state") or {}
    token = state.get("implicitToken")
    snapshot = get_frame(evidence, "implicit_snapshot_result", token)
    request = get_frame(evidence, "implicit_selection_glb", token)
    reply = get_frame(evidence, "implicit_selection_glb_result", token)
    trace_path = path / "startup-trace.json"
    trace = json.loads(trace_path.read_text()) if trace_path.is_file() else {}
    origin = trace.get("timeOrigin")
    timing = state.get("selectionTiming") or {}
    submit = (state.get("fieldSubmission") or {}).get("submittedAt")
    pick = next(
        (
            sample["at"] for sample in evidence.get("startupReadiness", [])
            if sample.get("installedGeneration") == state.get("generation")
            and sample["picking"]
        ),
        None,
    )
    native_exports = [
        frame for frame in evidence["wire"]
        if frame.get("response") in {"export", "export2"}
    ]
    native_request_ids = {
        request_id(frame) for frame in evidence["wire"]
        if "export3d" in frame.get("commands", [])
    }
    native_final_reply = next(
        (
            frame["at"] for frame in native_exports
            if request_id(frame) in native_request_ids
        ),
        None,
    )
    trace_end = elapsed(trace.get("endedAt"), origin)
    during_open = (
        sample for sample in trace.get("heartbeat", [])
        if trace_end is None or sample["at"] <= trace_end
    )
    return {
        "run": path.name,
        "mode": evidence["mode"],
        "cold_ready": bool(checkpoint),
        "trace_recorded": bool(trace),
        "failures": evidence["failures"],
        "sockets": len(evidence["sockets"]),
        "implicit_zero_native": (
            all(frame.get("nativeSolids") == 0 for frame in (snapshot, reply))
            if evidence["mode"] == "implicit" else None
        ),
        "snapshot_to_selection_request_ms": elapsed(request.get("at"), snapshot.get("at")),
        "selection_round_trip_ms": elapsed(reply.get("at"), request.get("at")),
        "selection_worker_ms": reply.get("buildMs"),
        "selection_bytes": reply.get("payloadBytes"),
        "snapshot_page_clock_ms": elapsed(snapshot.get("at"), origin),
        "first_native_export_reply_page_clock_ms": elapsed(
            native_exports[0]["at"] if native_exports else None, origin
        ),
        "final_native_export_reply_page_clock_ms": elapsed(native_final_reply, origin),
        "field_submit_page_clock_ms": submit,
        "selection_install_page_clock_ms": timing.get("installedAt"),
        "selection_parse_to_install_ms": elapsed(timing.get("installedAt"), timing.get("parsedAt")),
        "field_submit_to_selection_install_ms": elapsed(timing.get("installedAt"), submit),
        "native_picker_observed_page_clock_ms": pick if evidence["mode"] == "native" else None,
        "first_model_pixels_page_clock_ms": trace.get("firstModelPixels"),
        "previous_frame_page_clock_ms": trace.get("lastBeforePixels"),
        "page_heartbeat_max_gap_ms": max((r["gap"] for r in during_open), default=None),
        "node_heartbeat_max_gap_ms": max((r["gap"] for r in trace.get("nodeHeartbeat", [])), default=None),
        "max_page_longtask_ms": max(
            (r["end"] - r["start"] for r in trace.get("events", []) if r["name"] == "longtask"),
            default=None,
        ),
        "focus": trace.get("focused"),
        "visibility": trace.get("visibility"),
        "trace_error": trace.get("traceError"),
        "pixels_before_selection_install": (
            trace["firstModelPixels"] < timing["installedAt"]
            if trace.get("firstModelPixels") is not None and "installedAt" in timing else None
        ),
        "presentation_ms": None,
    }


directory = Path(sys.argv[1])
results = [
    summarize(path)
    for path in sorted(directory.iterdir())
    if (path / "evidence.json").is_file()
]
print(json.dumps(results, indent=2))
