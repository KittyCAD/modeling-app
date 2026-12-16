import type { IElectronAPI } from '@root/interface'
import { signal } from '@preact/signals-core'
import type { KclManager } from '@src/lang/KclManager'
import type { CamParameters } from '@src/lib/cam/parameters'
import type { CamFeatureRequest } from '@src/lib/cam/types'
import { DEFAULT_DEFAULT_LENGTH_UNIT } from '@src/lib/constants'
import { isStepFile } from '@src/lib/fileExtensions'
import { getSettingsFromActorContext } from '@src/lib/settings/settingsUtils'
import { StepSchema } from '@src/lib/stepSchema'

export const isCamExportRunning = signal(false)

export async function generateFullCam(
  runLocalCam: NonNullable<IElectronAPI['runLocalCam']>,
  model: KclManager,
  isCurrent = () => true,
  onStepExported?: () => void,
  parameters?: CamParameters
) {
  if (isCamExportRunning.peek())
    return Promise.reject(new Error('CAM is already running.'))
  if (
    model.isExecutingSignal.peek() ||
    model.hasEditsSinceLastExecutionSignal.peek()
  ) {
    return Promise.reject(
      new Error('Render the current model before exporting to CAM.')
    )
  }
  const sourcePath = model.path
  const projectPath = model.systemDeps.projectPath.peek()
  if (!projectPath)
    return Promise.reject(new Error('Open a project before exporting to CAM.'))
  const sceneGeneration = model.engineSceneGenerationSignal.peek()
  const ast = model.ast
  if (model.hasErrors() || ast.body.length === 0) {
    return Promise.reject(
      new Error('CAM export needs a rendered model without KCL errors.')
    )
  }
  const sameModel = () =>
    isCurrent() &&
    model.path === sourcePath &&
    model.systemDeps.projectPath.peek() === projectPath &&
    model.ast === ast &&
    model.engineSceneGenerationSignal.peek() === sceneGeneration &&
    !model.isExecutingSignal.peek() &&
    !model.hasEditsSinceLastExecutionSignal.peek()

  isCamExportRunning.value = true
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
    if (!sameModel()) {
      return Promise.reject(
        new Error('The model changed during STEP export. Run CAM export again.')
      )
    }
    const stepFiles = files?.filter((file) => isStepFile(file.name))
    const step = stepFiles?.[0]
    if (stepFiles?.length !== 1 || !step?.contents.byteLength) {
      return Promise.reject(
        new Error('CAM export requires one nonempty STEP file.')
      )
    }

    onStepExported?.()
    const args = [step.contents, sourcePath, projectPath] as const
    const run = {
      ...(parameters
        ? await runLocalCam(...args, parameters)
        : await runLocalCam(...args)),
      sourcePath,
      projectPath,
    }
    if (sameModel()) model.camRun.value = run
    return run
  } finally {
    isCamExportRunning.value = false
  }
}

export async function generateReviewedCam(
  runFeatureCam: NonNullable<IElectronAPI['runFeatureCam']>,
  model: KclManager,
  request: CamFeatureRequest,
  isCurrent: () => boolean
) {
  if (isCamExportRunning.peek())
    return Promise.reject(new Error('CAM is already running.'))
  if (!isCurrent()) {
    return Promise.reject(
      new Error('The model changed. Refresh the DfM report and try again.')
    )
  }
  const projectPath = model.systemDeps.projectPath.peek()
  if (!projectPath)
    return Promise.reject(new Error('Open a project before exporting to CAM.'))
  isCamExportRunning.value = true
  try {
    const run = {
      ...(await runFeatureCam({ ...request, projectPath })),
      sourcePath: request.sourcePath,
      projectPath,
    }
    if (isCurrent() && model.systemDeps.projectPath.peek() === projectPath)
      model.camRun.value = run
    return run
  } finally {
    isCamExportRunning.value = false
  }
}
