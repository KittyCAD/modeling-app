import type { IElectronAPI } from '@root/interface'
import type { KclManager } from '@src/lang/KclManager'
import { camDisplayText } from '@src/lib/cam/displayText'
import { generateFullCam, isCamExportRunning } from '@src/lib/cam/generate'
import toast from 'react-hot-toast'

export { isCamExportRunning }

export async function exportCam(electron: IElectronAPI, model: KclManager) {
  if (!electron.runLocalCam || isCamExportRunning.peek()) return
  const toastId = toast.loading('Exporting STEP for CAM...')
  try {
    const run = await generateFullCam(
      electron.runLocalCam,
      model,
      undefined,
      () => {
        toast.loading('Generating CAM...', { id: toastId })
      }
    )
    toast.success(
      <span>
        CAM output is ready.{' '}
        <button
          type="button"
          className="text-primary underline"
          onClick={() => {
            electron.showInFolder(
              electron.path.join(run.directory, 'geometry-plan.json')
            )
          }}
        >
          Show files
        </button>
      </span>,
      { id: toastId, duration: 15_000 }
    )
  } catch (error) {
    console.error(error)
    toast.error(
      error instanceof Error
        ? camDisplayText(error.message)
        : 'CAM export failed.',
      {
        id: toastId,
        duration: 10_000,
      }
    )
  }
}
