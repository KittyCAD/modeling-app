# Composer

## Local command suggestions

Fuse still searches command names and descriptions immediately, including prior usage. After a 90 ms pause, Composer asks the optional Plankton semantic search service to score the current command list. Each command can supply short examples in the user's vocabulary. For Fillet, “Round the sharp edges” gives the model a phrase to compare against even when the user never types “fillet”.

The service owns one lazy worker per application. It knows only text and scores. The Composer owns the current draft, available commands and selection. A reply is useful only for the same draft, service and catalog. Up to three additional enabled matches scoring at least 0.55 appear after fuzzy results. These suggestions require explicit selection. A worker failure leaves ordinary command search and chat available.

### Previewing a sequence

Try `Extrude 5 mm then Fillet 2 mm`. Composer separates two to five steps on “then” or “→”. Each step can match an exact command name or a semantic result scoring at least 0.60 with a lead of 0.06. Ambiguous or unavailable steps stay unresolved. Commands can declare a preview argument for one length or angle. Composer shows a literal only if that argument exists and its units match.

The preview never runs a command. It uses the current selection for availability, so a later step that depends on an earlier result can appear unresolved.

### Repeating the comparison

Run `POTION_BENCH=1 npm run test:integration -- src/lib/composer/searchBenchmark.spec.ts`. Set `POTION_FP32` to the original model.safetensors path to include the full precision baseline.

These are hits at rank one / within the first three results. The last column counts chat prompts with at least one command result. The two unfiltered model baselines always return a ranking.

| Search | Exact (20) | Short or typo (20) | Paraphrase (60) | Chat (20) |
| --- | --- | --- | --- | --- |
| Fuse | 20/20 | 18/19 | 1/1 | 0 |
| Potion without examples | 20/20 | 9/11 | 19/32 | 20 |
| Potion with examples | 20/20 | 9/11 | 32/43 | 20 |
| Composer with both | 20/20 | 19/20 | 21/28 | 1 |

This is a tuning set of 120 hand-written English prompts against 51 modeling commands. It excludes live actor constraints and project-specific extensions. The timings measure warm in-process ranking, excluding debounce, worker startup, messaging and UI rendering. Use fresh prompts from real sessions to assess how well these thresholds generalize.

## Zookeeper skills

- `resources/zookeeper.skills/<environment>/<account>/metric.md` can contain instructions such as “Use millimeters and show the dimensions.” Refocus the window to refresh the list. Type `$metric` in a message. The editor decorates the reference and reads the Markdown on submission. The instructions become part of the prompt sent to Zookeeper.
- `.zoo/zookeeper.skills/metric.md` belongs to the open project. Use `$project:metric` to include it. This explicit prefix prevents a project from replacing personal instructions of the same name.

Ask Zookeeper to create a skill in a project conversation. The `skills.create` client command requires `scope` (user or project), `name` (up to 64 letters, digits, hyphens or underscores, starting with a letter or digit) and `instructions` (up to 4,000 characters). Zookeeper proposes a scope from the request. The client shows the destination and text before creating a Markdown file. Existing files are never replaced. Saving refreshes the Composer automatically.

After a short pause, Composer uses the local search worker to suggest at most one skill by name. Give skills descriptive names like `manufacturing-review`. Click the suggestion or select it with the arrow keys and Enter to insert a reference. Enter alone still sends your message. Type `$` to browse all skills, including ambiguous matches. The worker only sees skill names and the query. Skill files stay unread until submission.

Skills are instructions. They do not grant tools, execute scripts or change project permissions.
