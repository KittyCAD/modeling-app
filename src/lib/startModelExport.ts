import type { KclManager } from '@src/lang/KclManager'
import { startBackgroundExport } from '@src/lib/backgroundExport'
import type { ModelingCommandSchema } from '@src/lib/commandBarConfigs/modelingCommandConfig'
import { DEFAULT_DEFAULT_LENGTH_UNIT } from '@src/lib/constants'
import {
  captureExportReplay,
  exportReplay,
  exportReplaySolidWorks,
} from '@src/lib/exportReplay'
import { prepareExportDestination } from '@src/lib/exportSave'
import { gatherKclProjectSource } from '@src/lib/kclProjectSource'
import { modelExportFormat } from '@src/lib/modelExportFormat'

type ExportData = ModelingCommandSchema['Export']

export function startModelExport({
  data,
  kclManager,
  fileName,
  baseUnit = DEFAULT_DEFAULT_LENGTH_UNIT,
}: {
  data: ExportData
  kclManager: KclManager
  fileName: string
  baseUnit?: ExportData['scale']
}) {
  return startBackgroundExport(async ({ setPhase, signal }) => {
    // Request the browser picker while the submit click still grants access.
    const destinationPromise = prepareExportDestination({
      fileOperations: kclManager.systemDeps.fileOperations,
      format: { type: data.type, storage: data.storage },
      fileName,
      signal,
    })
    const generate = (() => {
      if (data.type === 'sldprt') {
        const snapshot = captureWhileChoosing(
          Promise.all([
            captureExportReplay(kclManager, signal),
            gatherKclProjectSource(kclManager),
          ])
        )
        return async () => {
          const [replay, source] = await snapshot()
          signal.throwIfAborted()
          return exportReplaySolidWorks(
            replay,
            { type: 'sldprt', default_length_unit: baseUnit },
            source,
            signal,
            setPhase
          )
        }
      }

      const { camControls } = kclManager.sceneInfra
      const format = modelExportFormat(data, {
        baseUnit,
        namedViews: kclManager.execState.namedViews,
        fallbackDistance: camControls.camera.position.distanceTo(
          camControls.target
        ),
      })
      const snapshot = captureWhileChoosing(
        captureExportReplay(kclManager, signal)
      )
      return async () => {
        const source = await snapshot()
        signal.throwIfAborted()
        return exportReplay(source, format, signal, setPhase)
      }
    })()
    const destination = await destinationPromise
    if (!destination)
      return Promise.reject(new DOMException('Export canceled', 'AbortError'))
    signal.throwIfAborted()
    const files = await generate()
    signal.throwIfAborted()
    setPhase('saving')
    await destination.write(files, signal)
  })
}

/** Capture starts at submit. Delay surfacing any capture error until the picker closes. */
function captureWhileChoosing<T>(capture: Promise<T>) {
  const settled = capture.then(
    (value) => ({ value }),
    (error: unknown) => ({ error })
  )
  return async () => {
    const result = await settled
    if ('error' in result) return Promise.reject(result.error)
    return result.value
  }
}
