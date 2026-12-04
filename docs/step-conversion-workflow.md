# Experimental STEP conversion

Extends the STEP menu experiment in #13616 with background status and retry.

Choose **Convert** from the project menu or the desktop File menu, then select a STEP/STP file.
In hosted mode, confirm reasoning-credit usage to start a separate ZooKeeper conversation.
Select **Jobs in progress** in the bottom bar to see queued and running jobs,
requests for approval, and finished jobs. Scroll to a STEP conversion and
expand its row to see details and available actions. You can hide the tracker
while a conversion runs and reopen it after switching projects.

Choose **Remove from queue** to drop a waiting conversion, including one
waiting for credit approval. Choose **Cancel job** on a running conversion
to stop the attempt. If Zookeeper has already started, the app requests
cancellation and work already performed may use credits. The tracker shows
**Canceling…** while the worker stops. If the app loses contact before it can
confirm the stop, expand **Cancellation unconfirmed** for details. A canceled
conversion stays under **Finished** until you choose **Clear**. Stopping a
verification check preserves the earlier KCL so you can verify it again.

After a successful conversion, **Open KCL** opens the generated file for editing.
**Import to main.kcl** adds the converted model to the original project’s root
`main.kcl` and opens that file. Both actions use the same saved KCL files.
Importing the same result again reuses its existing reference.
Choose **Clear** on a finished row to remove it from the tracker. Saved project
files stay in place. If the result is still only in the tracker, you’ll see a
confirmation before it’s discarded.

Source files, status, and results are saved locally per account. Conversion runs
while ZDS is open. For a retryable failure, open the job details and confirm
a retry to start a new attempt from the saved STEP. The confirmation tells
you when the new attempt uses reasoning credits. Check the generated geometry
and parameter edits before use.

## Local cascade preview

Run this preview from a source checkout with the renderer and WASM bindings built.
Launch Electron with `ZDS_STEP_CASCADE_RUNNER` set to the absolute path of
`run_cascade.py` and `ZDS_STEP_CASCADE_CONFIG` set to its JSON configuration.
`ZDS_STEP_CASCADE_PYTHON` selects the launcher interpreter (default `python`).
`ZDS_STEP_CASCADE_OUTPUT` selects the records directory (default
`step-cascade` under the app's user-data directory).

Choose **Convert**. The first phase runs
the local stages and opens verified KCL through the existing result panel.
If they cannot finish the part, **Continue with ZooKeeper** authorizes the
metered fallback for that attempt using the model and CAD credentials of the
configured router runtime. The router reuses the local receipts and
supplies a qualifying Kangaroo partial when available. The conversion notes
identify the winning stage and the location of its validation records.

With `native_zoo_cli` configured, paid results require Zoo-native validation.
For a saved fallback that only passed the local exporter, **Verify in Zoo**
submits that exact generated KCL project to production Zoo CAD at
`api.zoo.dev`. The original STEP stays local for the geometry comparison.
The check reuses the existing job and starts no model turn. A verification
failure displays the measured reason and keeps the generated files in the job's
records.

In a preview configured for native validation, **Continue with ZooKeeper**
also authorizes one repair for a KCL execution error. ZooKeeper receives the
generated project, original STEP, and the diagnostic from native export or
the desktop interpreter. The preview checks the revised project in its own
KCL runtime, exports it in Zoo, and compares its geometry to the STEP before
enabling **Open KCL**. These stages run while ZDS is open.
A saved, eligible failure offers **Repair with ZooKeeper** for the same attempt.
The benchmark keeps its separate execution and revision budgets.

## Checks

Focused tests cover file selection, credit confirmation, queue status, account
isolation, recovery, retry, output validation, and saving/opening KCL:

```sh
npx vitest run --project unit src/desktopStepCascade.test.ts src/preload.test.ts src/lib/stepConversion.test.ts \
  src/components/StatusBar/JobTracker.test.tsx src/components/StepConversions.test.tsx src/hooks/useStepFilePicker.test.tsx \
  src/lib/stepToKcl.test.ts
npx vitest run --project integration --retry 0 src/lib/stepConversion.spec.ts src/lib/stepConversionResult.spec.ts
```

The native-menu test checks selection and confirmation without starting paid
inference.

## Live desktop preview on November 30, 2026

The washer completed in the local feature builder. **Open KCL** loaded the
verified project and ZDS exported a STEP that passed independent occupied-volume
and sampled-surface comparisons against the source. Increasing the bore diameter
from 5.1562 to 6.1562 mm in ZDS preserved its 11.1252 mm outer diameter and
0.8128 mm thickness in the edited export.

On the slotted bracket, the first paid fallback received Kangaroo's terminal
partial. It produced two touching bodies for the single-solid source. The
desktop reported the unsuccessful conversion and withheld **Open KCL**.
An explicit retry supplied the runnable partial and source solid count and
produced a project that passed the local exporter and geometry checks. ZDS
opened that exact KCL but reported execution errors and produced no native
STEP. The bracket therefore has no verified desktop conversion. The
subsequent **Verify in Zoo** path was tested offline with a sealed project
and a fixture worker.
