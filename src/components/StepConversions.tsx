import { Dialog } from '@headlessui/react'
import type { TrackedJob } from '@src/components/StatusBar/JobTracker'
import { useApp } from '@src/lib/boot'
import {
  canClearStepConversion,
  canRemoveStepConversion,
  canRetryWithZookeeper,
  isCascadeJob,
  isUnverifiableSource,
  needsNativeVerification,
  type StepConversion,
  stepConversions,
} from '@src/lib/stepConversion'
import {
  importStepConversionToMain,
  saveStepConversionResult,
} from '@src/lib/stepConversionResult'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import toast from 'react-hot-toast'

export function StepConversionDialog(props: {
  source: File
  projectPath: string
  onClose: () => void
}) {
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState('')
  const panel = useRef<HTMLDivElement>(null)
  return (
    <Dialog
      open
      initialFocus={panel}
      onClose={() => {
        if (!starting) {
          props.onClose()
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50"
    >
      <Dialog.Panel
        ref={panel}
        tabIndex={-1}
        className="max-w-md rounded bg-chalkboard-10 p-6 shadow-lg dark:bg-chalkboard-90"
      >
        <Dialog.Title className="text-lg font-semibold">
          Convert file to editable KCL
        </Dialog.Title>
        <p className="my-3 break-all">{props.source.name}</p>
        <p>
          {window.electron?.stepCascade
            ? 'Design Studio will try to convert this file without using reasoning credits. If the part needs Zookeeper, you’ll be asked before any credits are used.'
            : 'Starting conversion sends this STEP file to Zookeeper and uses reasoning credits. Check the resulting geometry and parameter edits before using it.'}
        </p>
        <p className="my-3">
          Keep Design Studio open while the conversion runs. Select{' '}
          <strong>Jobs in progress</strong> in the status bar to check on your
          file.
        </p>
        {error && <p role="alert">{error}</p>}
        <div className="mt-4 flex justify-end gap-3">
          <button type="button" onClick={props.onClose} disabled={starting}>
            Cancel
          </button>
          <button
            type="button"
            disabled={starting}
            onClick={() => {
              setStarting(true)
              void stepConversions
                .enqueue(props.projectPath, props.source)
                .then(props.onClose)
                .catch((reason: unknown) => {
                  setError(
                    reason instanceof Error
                      ? reason.message
                      : 'Could not start conversion.'
                  )
                  setStarting(false)
                })
            }}
          >
            {starting ? 'Saving source…' : 'Start conversion'}
          </button>
        </div>
      </Dialog.Panel>
    </Dialog>
  )
}

function ConversionError({ error }: { error: string }) {
  // Older saved jobs contain the full Electron IPC rejection.
  const detail = error
    .replace(
      /^Error invoking remote method 'step-cascade\.run': (?:Error: )?/,
      ''
    )
    .replace(
      /^Reopen the STEP cascade preview.*$/,
      'This attempt cannot resume. The original STEP file is saved.'
    )
  let message = detail
  if (isUnverifiableSource(detail)) {
    message =
      'Design Studio could not verify a closed surface for this part. Conversion stopped before using Zookeeper credits. You can still import the original STEP.'
  } else if (
    detail.startsWith(
      'STEP conversion returned no verified project (desktop_execution_error)'
    )
  ) {
    message =
      'The desktop editor could not execute the generated KCL. The technical details show which expression failed.'
  } else if (
    detail.startsWith('STEP conversion returned no verified project')
  ) {
    message = /\bBooleanSubtract\b/.test(detail)
      ? 'A cut failed while building the generated KCL. You can keep using the original STEP.'
      : 'Conversion could not verify an editable KCL model. You can keep using the original STEP.'
  } else if (
    detail.startsWith('STEP conversion stopped. See ') ||
    (detail !== error && /\b(?:ENOENT|EACCES|EPERM|ENOSPC)\b/.test(detail))
  ) {
    message =
      'The conversion stopped before it finished. See the technical details for the cause.'
  }
  return (
    <>
      <p className="text-sm" role="alert">
        {message}
      </p>
      {message !== detail && (
        <details className="text-sm">
          <summary className="cursor-pointer">Technical details</summary>
          <p className="break-words">{detail}</p>
        </details>
      )}
    </>
  )
}

function conversionStatus(
  job: StepConversion
): Pick<TrackedJob, 'status' | 'statusLabel'> {
  if (job.status === 'canceled' && job.error) {
    return { status: 'canceled', statusLabel: 'Cancellation unconfirmed' }
  }
  if (job.status === 'needs-credits') {
    return { status: 'needs-attention', statusLabel: 'Waiting for approval' }
  }
  if (job.status === 'completed' && needsNativeVerification(job)) {
    return {
      status: 'needs-attention',
      statusLabel: 'Zoo verification required',
    }
  }
  if (job.status === 'running' && isCascadeJob(job)) {
    if (job.repairNative) {
      return {
        status: 'running',
        statusLabel: 'Repairing and testing the KCL in Zoo',
      }
    }
    if (job.verifyNativeOnly) {
      return { status: 'running', statusLabel: 'Checking the saved KCL in Zoo' }
    }
    return {
      status: 'running',
      statusLabel: job.allowFallback
        ? 'Converting with Zookeeper'
        : 'Converting STEP',
    }
  }
  return { status: job.status }
}

/** Keep the queue connected while status is hidden or the user changes projects. */
export function StepConversionSync() {
  const { auth } = useApp()
  const token = auth.useToken()
  const user = auth.useUser()
  useEffect(() => {
    void stepConversions
      .configure(user?.id ?? '', token)
      .catch(() => toast.error('Could not load saved STEP conversions.'))
  }, [user?.id, token])
  useEffect(
    () => () => {
      void stepConversions.configure('', '')
    },
    []
  )
  return null
}

export function useStepConversionJobs(): TrackedJob[] {
  const jobs = useSyncExternalStore(
    stepConversions.subscribe,
    stepConversions.getSnapshot
  )
  return jobs.map((job) => ({
    id: `step-conversion:${job.id}`,
    kind: 'STEP conversion',
    title: job.source.name,
    ...conversionStatus(job),
    onRemove: canRemoveStepConversion(job)
      ? () => stepConversions.remove(job.id)
      : undefined,
    onCancel:
      job.status === 'running'
        ? () => stepConversions.cancel(job.id)
        : undefined,
    onClear: canClearStepConversion(job)
      ? () => stepConversions.clear(job.id)
      : undefined,
    clearConfirmation:
      job.status === 'completed' && !job.savedPath
        ? 'This KCL has not been saved to your project. Clearing the job will discard the result.'
        : undefined,
    details:
      (job.status !== 'canceling' && job.error) ||
      job.status === 'completed' ||
      job.status === 'failed' ||
      job.status === 'needs-credits' ? (
        <StepConversionDetails key={job.id} job={job} />
      ) : undefined,
  }))
}

function StepConversionDetails({ job }: { job: StepConversion }) {
  const { projectSession } = useApp()
  const [pending, setPending] = useState<'open' | 'import'>()
  const [retrying, setRetrying] = useState(false)
  async function handleResult(action: 'open' | 'import') {
    if (pending) {
      return
    }
    setPending(action)
    try {
      if (action === 'open') {
        const path = await saveStepConversionResult(job, projectSession)
        await projectSession.openFile(path, { projectPath: job.projectPath })
      } else {
        await importStepConversionToMain(job, projectSession)
      }
    } catch (error) {
      toast.error(
        action === 'open'
          ? 'Could not save or open the result. The conversion is retained. Try opening it again.'
          : `Could not import the result into main.kcl. ${error instanceof Error ? error.message : 'Try again.'}`
      )
    } finally {
      setPending(undefined)
    }
  }
  return (
    <div className="space-y-1">
      {job.error && <ConversionError error={job.error} />}
      {canRetryWithZookeeper(job) && job.status === 'completed' && (
        <p className="text-sm">
          This result still needs verification. You can start a new conversion
          from the original STEP file.
        </p>
      )}
      {job.status === 'needs-credits' && window.electron?.stepCascade && (
        <>
          {job.fallbackInput === 'blank' && (
            <p className="text-sm">
              Zookeeper will build the model from the original STEP file.
            </p>
          )}
          {job.fallbackInput === 'kangaroo_partial' && (
            <p className="text-sm">
              Zookeeper will start with the partially converted model.
            </p>
          )}
          {job.fallbackInput === 'search_pending' && (
            <p className="text-sm">
              Zookeeper will use a partial model if one is available. Otherwise,
              it will start from the STEP file.
            </p>
          )}
          <p className="text-sm">
            Zookeeper can take several minutes and can use reasoning credits
            even if the conversion fails.
          </p>
          {window.electron.stepCascade.requiresNativeValidation && (
            <p className="text-sm">
              Continuing includes one repair if Zoo cannot run the KCL.
              Zookeeper receives the STEP file, generated project and error
              message for the repair, which uses additional credits.
            </p>
          )}
          <button
            type="button"
            onClick={() => {
              void stepConversions
                .approveFallback(
                  job.id,
                  window.electron?.stepCascade?.requiresNativeValidation ===
                    true
                )
                .catch(() => toast.error('Could not continue the conversion.'))
            }}
          >
            Continue with Zookeeper
          </button>
        </>
      )}
      {job.status === 'failed' &&
        window.electron?.stepCascade &&
        (job.repairState === 'available' ||
          job.repairState === 'recoverable') && (
          <>
            <p className="text-sm">
              {job.repairState === 'available'
                ? 'Zookeeper can use the saved KCL, original STEP and error message for one repair. This uses additional reasoning credits. Zoo will check the revised project.'
                : 'The repair was already submitted. Recovering it uses no new reasoning credits.'}
            </p>
            <button
              type="button"
              onClick={() => {
                void stepConversions
                  .repairNative(job.id)
                  .catch(() => toast.error('Could not resume this conversion.'))
              }}
            >
              {job.repairState === 'available'
                ? 'Repair with Zookeeper'
                : 'Recover repair'}
            </button>
          </>
        )}
      {window.electron?.stepCascade &&
        needsNativeVerification(job) &&
        (job.status === 'completed' ||
          (job.status === 'failed' &&
            job.verifyNativeOnly &&
            job.repairState !== 'available' &&
            job.repairState !== 'recoverable')) && (
          <>
            <p className="text-sm">
              Verification sends the generated KCL to Zoo. The original STEP
              file stays on this device. This check uses no reasoning credits.
            </p>
            <button
              type="button"
              onClick={() => {
                void stepConversions
                  .verifyNative(job.id)
                  .catch(() => toast.error('Could not start Zoo verification.'))
              }}
            >
              Verify in Zoo
            </button>
          </>
        )}
      {job.status === 'completed' && !needsNativeVerification(job) && (
        <>
          <p className="text-sm">Check geometry and parameter edits.</p>
          {job.summary && (
            <details>
              <summary>Conversion notes</summary>
              <p className="whitespace-pre-wrap text-sm">{job.summary}</p>
            </details>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!!pending}
              onClick={() => void handleResult('open')}
            >
              {pending === 'open' ? 'Opening…' : 'Open KCL'}
            </button>
            <button
              type="button"
              disabled={!!pending}
              onClick={() => void handleResult('import')}
            >
              {pending === 'import' ? 'Importing…' : 'Import to main.kcl'}
            </button>
          </div>
        </>
      )}
      {(canRetryWithZookeeper(job) ||
        (job.status === 'failed' &&
          !isUnverifiableSource(job.error) &&
          !job.verifyNativeOnly)) &&
        (retrying ? (
          <div>
            <p className="text-sm">
              {isCascadeJob(job) && window.electron?.stepCascade
                ? 'Design Studio will retry from the saved STEP file. You’ll be asked before Zookeeper uses reasoning credits.'
                : 'Retrying sends the saved STEP file to Zookeeper and uses reasoning credits, even if the conversion fails.'}
            </p>
            <button
              type="button"
              onClick={() => {
                setRetrying(false)
                const attempt = canRetryWithZookeeper(job)
                  ? stepConversions.retryWithZookeeper(job.id)
                  : stepConversions.retry(job.id)
                void attempt.catch(() =>
                  toast.error('Could not queue the retry.')
                )
              }}
            >
              Retry conversion
            </button>
            <button
              type="button"
              className="ml-3"
              onClick={() => setRetrying(false)}
            >
              Cancel
            </button>
          </div>
        ) : (
          <button type="button" onClick={() => setRetrying(true)}>
            Retry…
          </button>
        ))}
    </div>
  )
}
