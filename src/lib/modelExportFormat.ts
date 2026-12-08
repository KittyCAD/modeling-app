import type { OutputFormat3d } from '@rust/kcl-lib/bindings/ModelingCmd'
import type { ExecState } from '@src/lang/wasm'
import { namedViewsForExport } from '@src/lang/std/kclNamedViews'
import type { ModelingCommandSchema } from '@src/lib/commandBarConfigs/modelingCommandConfig'
import { DEFAULT_DEFAULT_LENGTH_UNIT } from '@src/lib/constants'
import { StepSchema } from '@src/lib/stepSchema'

type ExportData = ModelingCommandSchema['Export']

export function modelExportFormat(
  data: Exclude<ExportData, { type: 'sldprt' }>,
  {
    namedViews,
    fallbackDistance,
    baseUnit = DEFAULT_DEFAULT_LENGTH_UNIT,
  }: {
    namedViews: ExecState['namedViews']
    fallbackDistance: number
    baseUnit?: ExportData['scale']
  }
) {
  const { up, scale, schema, ...formatData } = data
  const format = {
    ...formatData,
  } as Partial<OutputFormat3d> & Pick<OutputFormat3d, 'type'>
  const exportScale = scale ?? baseUnit

  if (format.type === 'gltf' || format.type === 'step') {
    format.views = namedViewsForExport({
      namedViewResolution: namedViews,
      fallbackDistance,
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
  return format
}
