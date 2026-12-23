# Interaction performance

The controlled suite compares the PR merge against its first parent on the same
visible macOS Electron runner. It detects added latency in a fixed workload, while
reporting the absolute 150 ms target separately. Existing target breaches remain
visible as performance debt; a single noisy click does not decide the PR result.
No retries, discarded warm-up inputs, or Test Analysis Bot overrides are allowed.

## What is measured

Home measures command-palette open and close on the initial Home workspace,
whether it opens on the dashboard or a library. Setup waits for the workspace
and palette launcher without navigating to a different library.
A loaded small modeling project
measures those actions plus:

- Code Editor and Project Files open and close.
- Feature Tree open and close, including expanding and collapsing its first
  sketch group.
- Transform tools menu open and close.
- Extrude launch from the toolbar and cancellation from its selection prompt.

These controls are chosen from core modeling workflows, not usage telemetry.
Modeling starts with Code open and Files/Feature Tree closed, so Code runs
close-then-open. Each cycle restores that layout without discarded setup clicks.
The fixture is `rust/kcl-lib/tests/named_views_hide_extrude/input.kcl` from the
selected harness. Large projects, switching files within one project, typing,
keyboard shortcuts, native menus, panel-header close buttons, camera motion, and
completed modeling operations are not covered by this gate.

`definitions.ts` fixes the identities and 150 ms targets. `outcomes.ts` matches
existing test IDs and pre-click toggle state, then checks usable content or
unmount. Code opening requires visible editable CodeMirror content; Files opening
requires visible enabled entries. Feature Tree and sketch-group opening require
visible, enabled operation buttons; expanding a caret alone is insufficient.
Transform opening requires usable Translate and Rotate choices. Extrude opening
requires its visible selection prompt and enabled input, whose transparent overlay
is intentional. Cancellation and search-palette closing have distinct identities.
These endpoints measure the readiness of individual controls.
The same collector and outcome definitions are built into both revisions.
Existing annotations are additionally checked by `zds/interaction-expectations`.

- **Outcome latency** spans trusted pointerdown through the declared usable DOM
  outcome, observed after a rendering opportunity. This includes transitions and
  asynchronous work, but is not proof that a frame reached the physical display.
- **Event Timing** includes browser input delay, handler processing, and
  presentation delay, including preceding pointer handlers. Durations are rounded
  to 8 ms. Filtered or late entries stay unreported, never zero. A one-second final
  observation window adds no inputs or measured delay, and is not a delivery
  guarantee. Only fully observed presentation strata receive a comparison verdict.
  Every outcome and presentation stratum is required for a passing gate; incomplete
  coverage remains unavailable and makes the result inconclusive unless another
  stratum already demonstrates a regression. Both results fail the check.

Normal release builds exclude the recorder, completion checks, measurement API
and navigation marks. Optimized test builds opt in with
`VITE_INTERACTION_PERFORMANCE=1`. These builds record renderer WASM initialization
and KCL execution in the browser performance timeline. The click recorder runs
only when the harness requests it. There is no customer telemetry.

## Project navigation

Each Modeling comparison records three timelines in the same Electron process.
The two local projects use the same KCL fixture and have distinct empty text
files so a row from the previous project cannot satisfy Files readiness.

| Journey | Time zero | First usable content |
| --- | --- | --- |
| Open | Trusted pointerdown on the project card in the loaded library | Visible, editable CodeMirror with project text in the controlled layout |
| Reload | Start of a new renderer document on the project URL | Visible, enabled destination file row in the default Design layout |
| Switch | Trusted pointerdown on the retained first tab after opening and settling the second project | Visible, enabled destination file row in Design |

Open precedes the ordinary control workload. Reload and switch follow the final
click capture so they cannot warm up scored controls or affect click counts.
Reload includes a new renderer WASM initialization. The Electron main process
and host caches are already warm. It does not measure application launch.

Read `captures[].navigation` in `comparison.json` for the renderer timestamps
relative to each origin, in milliseconds. The active tab label, usable content,
connected viewport, enabled Extrude and settled local model are observed on
animation frames. The connected viewport can first be observed after execution
has started. WASM starts before fetch and is ready after module initialization
and runtime flags. Execution spans the first successful run for the destination
source, including the engine command drain. Source paths stay in the renderer.

The top-level `navigation` table and workflow summary show base and candidate
medians and the median of paired differences. Negative content offsets mean
the UI was usable before that milestone. For example, a content time of 120 ms
and execution start at 500 ms give `contentMinusExecutionStartMs = -380`.
On open and switch, WASM has already loaded. Its negative timestamps remain
in the raw samples and are omitted from the comparison table.

All three observations are required in order for each Modeling session.
Missing or malformed evidence invalidates collection. Navigation latency is
diagnostic until it has its own calibration. These operations include engine
and disk work and do not use the 150 ms control target or the click regression
rule.

## Paired decision

The fixed schedule has ten paired blocks, five base-first and five candidate-first,
with one fresh Electron process per context and variant. Every renderer performs
one first-use cycle and ten repeated cycles. All 3,520 ordinary clicks are retained.
First-use means the first input to the control in that renderer, not a cold host
GPU cache or the first mount of a default-open pane.

For each interaction and context, compare first-use latency, the median of its ten
repeated inputs, and their maximum. The renderer/session is the sampling unit;
ten clicks in one renderer are not ten independent trials. The maximum protects
against repeated-use stalls that a mean or median would hide.

The provisional regression rule requires a median paired increase of at least
24 ms, a positive increase in at least nine of ten pairs, and positive median
increases in both execution-order groups. Apply it to every outcome stratum and
fully observed Event Timing stratum. This is an engineering rule requiring native
A/A and injected-delay calibration, not a statistical guarantee for all changes.
Smaller or rare slowdowns outside the sampled workload can escape detection.
Missing Event Timing cannot remove a comparison and turn a regression green.
The [Event Timing API](https://www.w3.org/TR/2026/WD-event-timing-20260223/)
filters events below its minimum 16 ms threshold and has no per-input delivery
acknowledgment. A legitimately fast or unreported event can therefore make this
gate inconclusive. Diagnose that measurement gap; do not label it a regression,
substitute zero, or retry it away.

Missing sessions, outcomes, duplicates, unexpected inputs, invalid records,
visibility interruptions, retries, repeats, skipped probes, changed order, and
partial CLI selections fail collection. Timing decisions happen after the complete
schedule so a slow sample cannot restart a worker and alter subsequent conditions.
Five mandatory harness probes then run on each build: delayed click, delayed
pointerdown, missing measurement, secondary-click/restart, and delayed modeling
content (Code, Files, Feature Tree, sketch children, transform tools, and Extrude).
They exercise the real application and verify that the collector rejects bad data
and includes injected delays.

## Builds and trust

CI resolves immutable baseline, candidate merge, PR-head, and harness commits.
The baseline is the tested merge's first parent, with its second parent required
to match the event PR head. The event's base SHA is retained and must be an
ancestor of that baseline. Main may have advanced before GitHub created the merge.
Each app uses its own locked dependencies, Wasm, generated bindings, and Electron
runtime.

The tested candidate supplies **one harness for both builds**. On a PR this is
the merge commit. On a push it is the pushed commit. This keeps Playwright,
fixtures, selectors, workload, six-file click overlay and scoring code together.
A PR updating a fixture exercises the fix immediately. A selector change still
needs to handle both UIs. An incompatible harness fails collection, with no
retry using another revision.

WASM and KCL timing hooks belong to their respective runtimes. For the first
comparison with an uninstrumented baseline, the build allows only two exact
before/after Git blob pairs containing the timing additions. The manifest
records and verifies these files separately. Once the baseline has the marks,
neither runtime is overlaid.

The automatic `interaction-performance-regression.yml` workflow runs only for PRs
and pushes. The existing `interaction-performance.yml` workflow accepts manual
dispatches only: every source checkout uses the dispatched `github.sha`, and
baseline override inputs are rejected. Automatic comparisons retain distinct
baseline and candidate commits.

For same-repository PRs, the automatic workflow updates one comment on the
current PR head. The comment links to the run and shows up to three regressed
or unavailable control checks. The project table shows PR medians in milliseconds
with the median of the paired changes in parentheses. For example, `165 (+12)`
means the PR took 165 ms at the median and the median pair was 12 ms slower.
The number of complete pairs is shown for each journey. Navigation timings and
the count of measurements missing the 150 ms target are diagnostic.

Only the comment job has permission to write to PRs. It receives display text
from the read-only measurement job and checks out no application code. If
collection fails before producing a report, the comment links to the failed run.
Publication failures leave the measurement result unchanged. Forks, Dependabot,
pushes and manual calibrations skip publication.

### Sharing optimized Wasm

App Tests publishes an optimized bundle from `build-wasm.yml` for the exact
merge commit on same-repository PRs and for each push to main. E2E, app builds
and automatic performance comparisons look for this bundle. A small Linux
runner checks the compiler job every 20 seconds. It falls back to a local
build if the job fails, is cancelled or skipped, or takes over two minutes
to start. A running compiler gets up to 15 minutes of total wait time.
If the compiler succeeds while other jobs are still running, the lookup
allows one more poll for the upload to appear. PR runs are indexed by
head SHA, but the artifact name and manifest must match the tested merge.
Only a push to main can supply the comparison baseline.

The consumer stages the archive outside its checkout and checks the GitHub
digest, commit, source tree, lockfiles and the complete set of payload files
before copying them. The bundle includes the KCL module, JavaScript and types,
committed bindings, display tessellator and preview reader. An unavailable,
expired or invalid artifact triggers a fresh build. This also covers the first
comparison against a baseline that predates the bundle. Manual calibration
still builds both copies independently. Static Analysis skips optimization
and never publishes or consumes the bundle.

The application build and native measurement actions use a separate sparse
checkout of the run's `github.sha`. Each variant uses its own locked dependencies.
The Mac downloads both apps, both Wasm bundles and the comparison plan in
parallel, then checks both builds before starting the single Electron worker.
Both sides must report matching Node versions for the app build and matching
Node, Rust and wasm-pack versions for the Wasm build. A mismatch stops the
comparison before measurement and logs the tool and both versions. Only manual
A/A calibration also requires identical build outputs.
The two performance workflows keep `cache-mode: none` and separate Namespace
cache tags for resolution, Wasm compilation, app builds and native measurement.

Source, locks, workload, harness files, and built artifacts are hashed and checked
before measurements. Build failures fail the final check. The raw comparison,
missing presentation evidence, 150 ms breaches, metadata, and all attempts are
retained for 30 days. TAB receives the final aggregate decision with every capture;
its responses cannot change CI's result.
Manual calibration is retained in GitHub artifacts and never published to TAB,
whose result identity does not distinguish calibration runs from PR comparisons.
This prevents either a passing control or an injected failure replacing PR health.

Review workload, threshold and coverage changes alongside the application.
They affect both sides of the PR's comparison. Matching hashes establish which
suite ran and whether both builds used it. They cannot establish that a changed
workload is still representative.

## Running measurements

Use visible Electron with `HEADLESS` unset, normal motion, the fixed 1200×800
viewport, and traces/video/screenshots disabled. Readiness waits cover settings,
authentication, fonts, and (for modeling) engine connection and scene execution.
Cloud sync is disabled from startup. These waits do not exercise scored controls.

The CI workflow builds and verifies both revisions automatically. For a local
same-app diagnostic, prepare the normal dependencies and matching Wasm, then:

```sh
cp rust/kcl-wasm-lib/pkg/kcl_wasm_lib_bg.wasm public/
VITE_INTERACTION_PERFORMANCE=1 VITE_ZOO_BASE_DOMAIN=dev.zoo.dev npm run tronb:vite:prod
NODE_ENV=production TARGET=desktop VITE_ZOO_BASE_DOMAIN=dev.zoo.dev \
  env -u HEADLESS npm exec -- playwright test --config=playwright.performance.config.ts --headed
```

The normal development API credential is needed through the existing credential
setup. CI requires `INTERACTION_BASE_APP_DIR` and `INTERACTION_CANDIDATE_APP_DIR`;
local runs default both to the current checkout. Local results are diagnostic and
do not establish native CI calibration or independently built source provenance.

Inspect `test-results/interaction-performance/comparison.json`, the workflow
summary, or the HTML report:

```sh
npm exec -- playwright show-report playwright-report/interaction-performance
```

## Calibration and rollout

Before treating this gate as stable, run a predeclared set of independent manual
A/A workflows against the exact same commit, preserving every attempt. Dispatch
the **Interaction performance calibration** workflow at the selected revision
with `calibration-fault: none`; no baseline ref is accepted. Both builds use that
run's immutable `github.sha`. Verify artifact identity before calling it an
identical-build comparison. The injected modes
`first`, `warm`, and `stall` add 64 ms to the candidate Home palette's real click
handler on its first input, every repeated input, or one of ten repeated inputs
respectively. They are allowed only for manual A/A runs and must fail the ordinary
comparison. They never convert an expected failure into a green performance check.

Manual jobs are named `Interaction performance calibration (<mode>)` so deliberate
failed calibration jobs are distinct from the PR's `Interaction performance
regression` check.

Examine the whole gate's false failures and detection results, not only individual
medians. Record all artifacts and the calibrated sensitivity. Passing a few A/A
runs cannot prove zero flakes; preserve the ability to diagnose future failures.

For a confirmed runner/setup failure, rerun the complete workflow on the same
commit and retain the failed attempt. A valid slow measurement is evidence, not a
reason to retry until green. Do not use `--repeat-each`, `--grep`, multiple workers,
or skipped probes to produce a passing gate.

## Discovery during functional tests

Ordinary web and Electron Playwright tests can collect additional report-only
samples. Build with `VITE_INTERACTION_PERFORMANCE=1`, then opt in to the fixture
with `PLAYWRIGHT_INTERACTION_DISCOVERY=1`. For example, after the optimized
Electron build above:

```sh
NODE_ENV=production TARGET=desktop VITE_ZOO_BASE_DOMAIN=dev.zoo.dev \
  PLAYWRIGHT_INTERACTION_DISCOVERY=1 INTERACTION_DISCOVERY_BUILD=optimized \
  npm exec -- playwright test --config=playwright.electron.config.ts \
  --grep=@desktop --workers=1
```

Each test gets raw JSON and a readable summary attachment. The reporter also
writes `test-results/interaction-discovery/discovery.jsonl` and `summary.txt`,
including scenario, project, attempt, worker, platform, build label, motion, and
viewport metadata. Unknown controls remain unattributed. Latency warnings,
collection errors, and unsupported instrumentation never change the functional
test's status. A normal release build reports `instrumentation-not-built`.

Discovery is partial: it covers the main page after fixture setup, checkpoints
once per second, and retains up to 32 documents per test. Full navigation can
lose inputs before the next checkpoint; same-document routes retain their
session. The final snapshot can precede delayed Event Timing delivery. Profile
changes observed at checkpoints exclude that document from aggregate summaries,
but changes between checkpoints can be missed. Raw snapshots remain available.

These results help expand the interaction inventory. Their fixtures, traces,
parallel workers, and partially observed profiles differ from the controlled
performance suite, so they are not enforcement measurements. Discovery is off by
default and explicitly disabled in `playwright.performance.config.ts` to avoid
competing recording sessions.

## Cache lifecycle regressions

JavaScript and Wasm expose no manual execution-cache reset. Rust owns file,
import, and engine-session cache validity.

The real-engine Rust cache contracts and Playwright lifecycle tests cover file
identity, same-file parse errors, imported files, engine reconnection, and scene
preferences without manual resets. The new Playwright cases disable the shared
API-route mocks. Backface pixels remain a strict regression against the deployed
engine until [engine#5348](https://github.com/KittyCAD/engine/pull/5348) is deployed.

Genuine Wasm panic recovery uses a separate compile-time-only fault build:

```sh
bash scripts/build-wasm-fault-injection.sh
npx playwright test --config=playwright.wasm-recovery.config.ts
```

Pass the approved development API credential to the test process, not the build.
CI runs this case once on Ubuntu. The opt-in `e2e-fault-injection` feature and all
generated artifacts stay separate from normal builds. Normal-build tests assert
that the panic hook does not exist.
