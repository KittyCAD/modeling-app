import type { IElectronAPI } from '@root/interface'
import { signal } from '@preact/signals-react'
import type { KclManager } from '@src/lang/KclManager'
import { DEFAULT_DEFAULT_LENGTH_UNIT } from '@src/lib/constants'
import { isStepFile } from '@src/lib/fileExtensions'
import { getSettingsFromActorContext } from '@src/lib/settings/settingsUtils'
import { StepSchema } from '@src/lib/stepSchema'
import toast from 'react-hot-toast'

export const isCamExportRunning = signal(false)

export async function exportCam(electron: IElectronAPI, model: KclManager) {
  if (!electron.runLocalCam || isCamExportRunning.value) return
  if (
    model.isExecutingSignal.value ||
    model.hasEditsSinceLastExecutionSignal.value
  ) {
    toast.error('Render the current model before exporting to CAM.')
    return
  }
  const sourcePath = model.path
  const sceneGeneration = model.engineSceneGenerationSignal.peek()
  const ast = model.ast
  if (model.hasErrors() || ast.body.length === 0) {
    toast.error('CAM export needs a rendered model without KCL errors.')
    return
  }

  isCamExportRunning.value = true
  const toastId = toast.loading('Exporting STEP for CAM...')
  try {
    const settings = getSettingsFromActorContext(model.systemDeps.settings)
    const files = await model.rustContext.export(
      {
        type: 'step',
        schema: StepSchema.Ap214,
        units: 'mm',
        coords: {
          forward: { axis: 'y', direction: 'negative' },
          up: { axis: 'z', direction: 'positive' },
        },
      },
      {
        settings: {
          modeling: {
            base_unit:
              settings.modeling.defaultUnit.current ??
              DEFAULT_DEFAULT_LENGTH_UNIT,
          },
        },
      }
    )
    if (
      model.path !== sourcePath ||
      model.ast !== ast ||
      model.engineSceneGenerationSignal.peek() !== sceneGeneration
    ) {
      toast.error(
        'The model changed during STEP export. Run CAM export again.',
        {
          id: toastId,
        }
      )
      return
    }
    const stepFiles = files?.filter((file) => isStepFile(file.name))
    const step = stepFiles?.[0]
    if (stepFiles?.length !== 1 || !step?.contents.byteLength) {
      toast.error('CAM export requires one nonempty STEP file.', {
        id: toastId,
      })
      return
    }

    toast.loading('Generating CAM...', { id: toastId })
    const run = await electron.runLocalCam(step.contents)
    model.camRun.value = { ...run, sourcePath }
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
    toast.error(error instanceof Error ? error.message : 'CAM export failed.', {
      id: toastId,
      duration: 10_000,
    })
  } finally {
    isCamExportRunning.value = false
  }
}
