import type { SnapshotView } from '@src/lib/openCascade/snapshot'
import { loadOpenCascade } from '@src/lib/openCascade/load'
import { previewKcl } from '@src/lib/openCascade/preview'

self.onmessage = async ({
  data,
}: MessageEvent<{
  source: string
  configuration: string
  views?: SnapshotView[]
  entrypoint?: string
  imports?: Record<string, string>
}>) => {
  try {
    const result = await previewKcl(
      data.source,
      await loadOpenCascade(),
      data.configuration,
      () => self.postMessage({ ready: true }),
      undefined,
      data
    )
    self.postMessage({ engine: 'opencascade', ...result })
  } catch {
    self.postMessage({
      status: 'error',
      diagnostics: ['Could not start the OpenCascade preview.'],
    })
  }
}
