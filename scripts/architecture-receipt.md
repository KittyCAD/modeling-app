# Review a PR locally

From a trusted checkout containing the scripts, supply the PR's immediate
target branch and optionally its tip (defaults to HEAD). Fetch both first if
needed. The comparison starts at their merge base and ignores working changes.

```sh
npm run --silent architecture:receipt -- origin/main HEAD
npm run --silent architecture:review -- origin/main HEAD > /tmp/review.md
```

The first command prints JSON. The second prepends the review rubric. Hand the
file to an agent with read-only Git access and provide the issue or intended
behavior. For an agent that accepts a prompt on standard input, pipe directly
to that command instead of saving the file. For example, with a locally
configured executable named by REVIEWER that reads stdin and prints its answer,

```sh
npm run --silent architecture:review -- origin/main HEAD | "$REVIEWER"
```

Use a wrapper for agent-specific options. Only use a provider authorized for
this code. The packet includes paths and commit IDs. The reviewer needs access
to both snapshots to verify claims. The scripts never invoke a model themselves.

Paths count both sides of moves. Concern lists group src/lib directories and
skip common test names. Potential impact lists other concerns containing quoted
@src/lib references to changed JS or TS modules, including implicit index paths.
These are text matches, including possible comments. Relative imports, indirect
dependencies and Plankton runtime wiring remain for review. No trace is collected.

For calibration, replay a known change with its original base and head. Record
independent human judgments before showing the receipt. Track missed findings,
false alarms and abstentions by rule across both local and cross-cutting changes.
Keep this advisory while gathering examples.

## Review in an existing agent session

Ask the agent to use [review-pr-architecture](../.agents/skills/review-pr-architecture/SKILL.md)
with the PR base and head. Agents without skill discovery can read that file
directly. The agent renders the expandable Markdown findings from the packet.
The JSON command alone makes no semantic judgments.

## Calibrate with a teammate

Ask an agent to “Use $calibrate-architecture-receipt to walk through the
first practice case. Show the changes and wait for a judgment.” Agents can
also read the [calibration skill](../.agents/skills/calibrate-architecture-receipt/SKILL.md)
directly. Say “pause” to get a checkpoint and paste it into a later session
with “Resume calibration from this checkpoint.”

For a fresh round after the original four cases, ask for “one new merged PR
that introduces a shared capability.” The original round left an open question
about how long state associated with an Area should survive after removal.

Try the [blind review worksheet](architecture-calibration/worksheet.md) before
reading the sample assessments.
