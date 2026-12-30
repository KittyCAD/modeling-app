import { localModelFormat } from '@src/clientSideScene/localRenderer/host'
import type { LocalRendererProgress } from '@src/clientSideScene/localRenderer/LocalRendererLoading'
import { DEFAULT_DEFAULT_LENGTH_UNIT } from '@src/lib/constants'
import type { KclSourceSnapshot } from '@src/lib/kcl/execution/sources'
import type { PreviewModel } from '@src/lib/kcl/previews/cache'
import { openKclGeometryExecution } from '@src/lib/kcl/scene/open'
import { isErr } from '@src/lib/trap'

/** One detached execution supplies exactly the data a local renderer can replay. */
export async function capturePreviewModel({
  sources,
  configuration,
  signal,
  onProgress,
  ...options
}: Omit<Parameters<typeof openKclGeometryExecution>[0], 'onDisconnect'> & {
  sources: KclSourceSnapshot
  configuration: object
  onProgress: (progress: LocalRendererProgress) => void
}): Promise<PreviewModel | Error> {
  const disconnected = new AbortController()
  const run = AbortSignal.any([signal, disconnected.signal])
  const scene = await openKclGeometryExecution({
    ...options,
    signal: run,
    onDisconnect: (error) => disconnected.abort(error),
  })
  if (isErr(scene)) return scene
  try {
    run.throwIfAborted()
    const { runtime, commands } = scene
    onProgress({ executing: runtime.executing, commands })
    const result = await runtime.execute(sources, configuration)
    run.throwIfAborted()
    const exported = await runtime.exportModel(localModelFormat)
    run.throwIfAborted()
    const glb = exported?.find((file) => file.name.endsWith('.glb'))?.contents
    if (!glb?.length) return new Error('No 3D geometry to display.')
    return {
      glb,
      artifacts: result.artifactGraph,
      defaultPlanes: result.defaultPlanes,
      defaultView: result.namedViews?.batch.defaultView ?? {},
      unit:
        runtime.fileSettings.peek().defaultLengthUnit ??
        DEFAULT_DEFAULT_LENGTH_UNIT,
    }
  } finally {
    await scene.dispose()
  }
}
