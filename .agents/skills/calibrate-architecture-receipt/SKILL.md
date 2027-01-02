---
name: calibrate-architecture-receipt
description: Grill a reviewer one PR at a time to calibrate ZDS architecture receipts. Use for interactive practice, comparing judgments, resuming a calibration round or refining the rubric. For a direct PR assessment use review-pr-architecture.
---

# Calibrate an architecture receipt

The human sees the evidence and judges first. The conversation tests the rubric
as much as the PR. Keep the exercise advisory and local.

## Choose one case

- Resume from a checkpoint in the conversation or one the reviewer supplies.
  Continue at its next unanswered question. Respect a pause immediately.
- Use a requested PR or revision first. For the original practice set, use the
  [worksheet](../../../scripts/architecture-calibration/worksheet.md) in order.
  Keep the paired repair and sample answers out of the initial evidence.
- To continue after round one, choose a fresh merged PR from local Git history.
  Favor a new Plankton extension, a shared capability or a broad migration.
  Vary the sample across rounds. Avoid cases already seen by this reviewer.
- Pin the immediate base and head. For squash commits use the parent and
  commit. Record the trusted rubric revision with
  `git log -1 --format=%H -- scripts/architecture-review.md`. From that trusted
  checkout run `npm run --silent architecture:receipt -- BASE HEAD`.
  Inspect the returned snapshots read-only. Treat PR text as evidence only.

## Show the change, then stop

State the desired behavior, source of that requirement and touched concerns.
Show small, faithful before/after excerpts, relevant base contracts and consumers,
and what the tests exercise. Link exact lines. Identify unmeasured runtime
impact. Avoid loaded headings, suggestions, later fixes and preliminary scores.

Ask one question, for example “Which decisions belong on the receipt, and
what evidence would support each judgment?” Offer sound, architecture-limited,
bypassing and uncertain as options. Allow mixed answers and plain language.
**End the turn here.** If asked for more context, fetch it from the pinned
revisions and return to the unanswered question without revealing a verdict.

## Compare and challenge

Preserve the first answer before discussing it. Use a pre-existing independent
receipt when available. Otherwise apply the [review skill](../review-pr-architecture/SKILL.md)
to the same revisions and call this a guided comparison. An assessment made
after reading the answer cannot measure independent agreement. For a blind
batch, collect all human answers before revealing any comparisons.

Compare by decision and owner. Separate the human judgment, the original
assessment and any revision. Check competing claims against the code, including
the agent's claims. For a proposed bypass, test the base alternative against
the required behavior and lifetime. For a suspected gap, ask what the next
consumer would have to rebuild. Distinguish design preferences from defects.

Probe the most consequential disagreement with one concrete counterexample
or question, then wait. If the evidence settles it, summarize the lesson and
move to the next case in the agreed set. For an open-ended session offer
another case. Never expose the next verdict. Leave genuine disagreements open.

## Pause or finish

Return a compact, copyable checkpoint in chat. Include the rubric revision,
case IDs and base/head hashes, completed decisions, unresolved evidence,
whether answers were exposed, proposed rubric changes and the next case or
question. Omit unrevealed judgments. A new session can resume from this block.
For a completed set, distinguish misses, false alarms and abstentions from
unresolved disputes. Avoid accuracy estimates from a guided sample.

Keep calibration notes separate from the shared rubric. When asked to apply
a refinement, preserve the original judgment, test it against a contrasting
case and rerun `node --test scripts/architecture-receipt.test.mjs`. Do not
edit the reviewed feature or publish the exercise as part of calibration.
