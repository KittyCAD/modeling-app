"""Attribute an opt-in cold-open CPU profile to the recorded page-clock stages."""

import json
import sys
from collections import Counter
from pathlib import Path


directory = Path(sys.argv[1])
trace = json.loads((directory / "startup-trace.json").read_text())
profile = json.loads((directory / "browser.cpuprofile").read_text())
evidence = json.loads((directory / "evidence.json").read_text())
nodes = {node["id"]: node for node in profile["nodes"]}
parents = {
    child: node_id
    for node_id, node in nodes.items()
    for child in node.get("children", [])
}
anchor = trace["traceClockAnchorMicros"]
page_mark = trace["mark"]

samples = []
sample_time = profile["startTime"]
for node_id, delta in zip(profile["samples"], profile["timeDeltas"], strict=True):
    sample_time += delta
    samples.append((page_mark + (sample_time - anchor) / 1000, node_id))

state = evidence["checkpoints"]["cold"]["state"]
timing = state.get("selectionTiming")
stages = [
    (event.get("callback"), event["at"], event["at"] + event["dur"] / 1000)
    for event in trace["traceEvents"]
    if event.get("mainThread")
    and event["name"] == "FunctionCall"
    and event.get("dur", 0) >= 700000
]
if timing:
    stages.append(("selection parse→install", timing["parsedAt"], timing["installedAt"]))

for stage, start, end in sorted(stages, key=lambda item: item[1]):
    counts = Counter()
    ancestors = Counter()
    for sample, node_id in samples:
        if not start <= sample < end:
            continue
        leaf = nodes[node_id]["callFrame"]
        counts[(leaf["functionName"], leaf["url"], leaf["lineNumber"] + 1)] += 1
        path = set()
        while node_id:
            frame = nodes[node_id]["callFrame"]
            path.add((frame["functionName"], frame["url"], frame["lineNumber"] + 1))
            node_id = parents.get(node_id)
        ancestors.update(path)
    print(json.dumps({
        "stage": stage,
        "start_ms": start,
        "end_ms": end,
        "samples": counts.total(),
        "most_sampled_leaves": counts.most_common(12),
        "most_sampled_stack_frames": ancestors.most_common(12),
    }))
