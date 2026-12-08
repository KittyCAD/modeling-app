import { type ReadonlySignal, signal } from '@preact/signals-core'
import { EXPORT_TOAST_MESSAGES } from '@src/lib/constants'
import toast from 'react-hot-toast'

export type ExportPhase = 'choosing' | 'rebuilding' | 'generating' | 'saving'

type ExportJobStatus = {
  phase: ExportPhase
  canceling: boolean
}

type ExportJob = {
  signal: AbortSignal
  setPhase: (phase: ExportPhase) => void
}

const status = signal<ExportJobStatus | undefined>(undefined)
export const backgroundExportStatus: ReadonlySignal<
  ExportJobStatus | undefined
> = status
let controller: AbortController | undefined

export function cancelBackgroundExport() {
  const current = status.peek()
  if (!current || current.canceling || current.phase === 'saving') return
  status.value = { ...current, canceling: true }
  controller?.abort()
}

/** Own a single export independently of the file or view that started it. */
export function startBackgroundExport(
  work: (job: ExportJob) => Promise<void>
): boolean {
  if (controller) return false

  const jobController = new AbortController()
  controller = jobController
  status.value = { phase: 'choosing', canceling: false }

  async function run() {
    try {
      // Invoke work before the first await so a picker opened by the callback
      // can use the browser's activation from the Export button.
      await work({
        signal: jobController.signal,
        setPhase: (phase) => {
          if (controller !== jobController || jobController.signal.aborted)
            return
          status.value = { phase, canceling: false }
        },
      })
      if (!jobController.signal.aborted)
        toast.success(EXPORT_TOAST_MESSAGES.SUCCESS)
    } catch (cause) {
      if (
        !jobController.signal.aborted &&
        !(
          (cause instanceof Error || cause instanceof DOMException) &&
          cause.name === 'AbortError'
        )
      ) {
        console.error('Export job failed', cause)
        toast.error(
          cause instanceof Error && cause.message
            ? cause.message
            : EXPORT_TOAST_MESSAGES.FAILED
        )
      }
    } finally {
      controller = undefined
      status.value = undefined
    }
  }

  void run()
  return true
}
