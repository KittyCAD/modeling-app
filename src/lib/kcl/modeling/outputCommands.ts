import toast from 'react-hot-toast'
import type { Store } from '@src/machines/modelingSharedTypes'
import type { OutputFormat3d } from '@rust/kcl-lib/bindings/ModelingCmd'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type { ModelingResults } from '@src/lib/kcl/execution/results'
import type { SceneInfra } from '@src/clientSideScene/sceneInfra'
import { namedViewsForExport } from '@src/lang/std/kclNamedViews'
import type { MachineManager } from '@src/lib/MachineManager'
import type { ModelingCommandSchema } from '@src/lib/commandBarConfigs/modelingCommandConfig'
import { StepSchema } from '@src/lib/stepSchema'
import {
  DEFAULT_DEFAULT_LENGTH_UNIT,
  EXPORT_TOAST_MESSAGES,
  MAKE_TOAST_MESSAGES,
  NO_INPUT_PROVIDED_MESSAGE,
} from '@src/lib/constants'
import { exportMake } from '@src/lib/exportMake'
import {
  gatherKclProjectSource,
  type ProjectSource,
} from '@src/lib/kclProjectSource'
import { exportSave } from '@src/lib/exportSave'
import type RustContext from '@src/lib/rustContext'

/** A command retains its initiating view even when focus moves elsewhere. */
interface OutputTarget {
  signal: AbortSignal
  current: () => boolean
}

function canDeliver({ signal, current }: OutputTarget, toastId?: string) {
  if (signal.aborted) {
    if (toastId) toast.dismiss(toastId)
    return false
  }
  if (current()) return true
  toast.error('The model changed. Render it again and retry.', { id: toastId })
  return false
}

/** The export command borrows the source project, camera and one view's output. */
export interface ExportSource
  extends ProjectSource,
    Pick<ModelingResults, 'ast' | 'hasErrors'> {
  fileOperations: FileOperationsRegistryService
  sceneInfra: Pick<SceneInfra, 'camControls'>
  execState: Pick<ModelingResults['execState'], 'namedViews'>
}

export const exportModel = async ({
  input,
  ...target
}: OutputTarget & {
  input?:
    | {
        data: ModelingCommandSchema['Export'] | undefined
        kclManager: ExportSource
        rustContext: Pick<RustContext, 'export' | 'exportSolidWorks'>
        defaultUnit?: Store['defaultUnit']
        fileName: string
      }
    | undefined
}) => {
  if (!input || !input.data) {
    return new Error(NO_INPUT_PROVIDED_MESSAGE)
  }
  if (!canDeliver(target)) return
  const { data, kclManager: model, rustContext, defaultUnit, fileName } = input

  if (model.hasErrors() || model.ast.body.length === 0) {
    let errorMessage = 'Unable to Export '
    if (model.hasErrors()) {
      errorMessage += 'due to KCL Errors'
    } else if (model.ast.body.length === 0) {
      errorMessage += 'due to Empty Scene'
    }
    console.error(errorMessage)
    toast.error(errorMessage)
    return new Error(errorMessage)
  }

  if (data.type === 'sldprt') {
    const toastId = toast.loading(EXPORT_TOAST_MESSAGES.START)
    try {
      const source = await gatherKclProjectSource(model)
      if (!canDeliver(target, toastId)) return
      const baseUnit = defaultUnit?.current ?? DEFAULT_DEFAULT_LENGTH_UNIT
      const files = await rustContext.exportSolidWorks(
        { type: 'sldprt', default_length_unit: baseUnit },
        { settings: { modeling: { base_unit: baseUnit } } },
        source
      )
      if (!canDeliver(target, toastId)) return
      await exportSave({
        canSave: () => canDeliver(target, toastId),
        fileOperations: model.fileOperations,
        files,
        toastId,
        fileName,
      })
    } catch (error) {
      if (target.signal.aborted) {
        toast.dismiss(toastId)
        return
      }
      console.error(error)
      toast.error(
        error instanceof Error ? error.message : EXPORT_TOAST_MESSAGES.FAILED,
        { id: toastId }
      )
    }
    return
  }

  const { up, scale, schema, ...formatData } = data
  const format = {
    ...formatData,
  } as Partial<OutputFormat3d>
  const exportScale =
    scale ??
    defaultUnit?.current ??
    // Fall back to app default units if the project setting is absent.
    DEFAULT_DEFAULT_LENGTH_UNIT

  if (format.type === 'gltf' || format.type === 'step') {
    const { camControls } = model.sceneInfra
    format.views = namedViewsForExport({
      namedViewResolution: model.execState.namedViews,
      fallbackDistance: camControls.camera.position.distanceTo(
        camControls.target
      ),
    })
  }

  // Set all the un-configurable defaults here.
  if (format.type === 'gltf') {
    format.presentation = 'pretty'
  }

  if (format.type === 'step') {
    format.schema = schema ?? StepSchema.Ap242
  }

  if (
    format.type === 'obj' ||
    format.type === 'ply' ||
    format.type === 'step' ||
    format.type === 'stl' ||
    format.type === 'rhino'
  ) {
    // Configure output orientation from export options.
    format.coords =
      up === 'y'
        ? {
            forward: {
              axis: 'z',
              direction: 'positive',
            },
            up: {
              axis: 'y',
              direction: 'positive',
            },
          }
        : {
            forward: {
              axis: 'y',
              direction: 'negative',
            },
            up: {
              axis: 'z',
              direction: 'positive',
            },
          }
  }

  if (
    format.type === 'obj' ||
    format.type === 'stl' ||
    format.type === 'ply' ||
    format.type === 'step' ||
    format.type === 'rhino'
  ) {
    format.units = exportScale
  }

  if (format.type === 'ply' || format.type === 'stl') {
    format.selection = { type: 'default_scene' }
  }

  const toastId = toast.loading(EXPORT_TOAST_MESSAGES.START)
  const files = await rustContext.export(
    format,
    {
      settings: { modeling: { base_unit: defaultUnit?.current ?? 'mm' } },
    },
    toastId
  )

  if (files === undefined) {
    // We already sent the toast message in the export function.
    return
  }

  if (!canDeliver(target, toastId)) return
  await exportSave({
    canSave: () => canDeliver(target, toastId),
    fileOperations: model.fileOperations,
    files,
    toastId,
    fileName,
  })
}

export const makeModel = async ({
  input,
  ...target
}: OutputTarget & {
  input?:
    | ({
        machineManager: MachineManager
        rustContext: Pick<RustContext, 'export'>
        fileName?: string
      } & ModelingCommandSchema['Make'])
    | undefined
}) => {
  if (input === undefined) {
    return new Error(NO_INPUT_PROVIDED_MESSAGE)
  }

  if (!canDeliver(target)) return
  const name = input.fileName || ''

  // Set the current machine.
  // Due to our use of singeton pattern, we need to do this to reliably
  // update this object across React and non-React boundary.
  // We need to do this eagerly because of the exportToEngine call below.
  if (input.machineManager === null) {
    console.warn(
      "machineManager is null. It shouldn't be at this point. Aborting operation."
    )
    return new Error('Machine manager is not set')
  }

  // Update the rest of the UI that needs to know the current machine
  input.machineManager.currentMachine = input.machine

  const format: OutputFormat3d = {
    type: 'stl',
    coords: {
      forward: {
        axis: 'y',
        direction: 'negative',
      },
      up: {
        axis: 'z',
        direction: 'positive',
      },
    },
    storage: 'binary',
    // Convert all units to mm since that is what the slicer expects.
    units: 'mm',
    selection: { type: 'default_scene' },
  }

  const toastId = toast.loading(MAKE_TOAST_MESSAGES.START)
  const files = await input.rustContext.export(
    format,
    {
      settings: { modeling: { base_unit: 'mm' } },
    },
    toastId
  )

  if (files === undefined) {
    // We already sent the toast message in the export function.
    return
  }

  if (!canDeliver(target, toastId)) return
  if (input.machineManager.currentMachine?.id !== input.machine.id) {
    toast.error('The selected printer changed. Try Make again.', {
      id: toastId,
    })
    return
  }
  await exportMake({
    files,
    toastId,
    name,
    machineManager: input.machineManager,
  })
}
