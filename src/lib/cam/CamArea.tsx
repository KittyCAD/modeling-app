import type { ViewportServices } from '@src/lib/cam/StepViewer'
import type { CamExecutor } from '@src/lib/cam/executor'
import { useSignals } from '@preact/signals-react/runtime'
import { lazy, Suspense, useEffect, useState } from 'react'
import { createEditorCleanup } from '@src/lib/editors/lifecycle'
import type { EditorAreaProps } from '@src/lib/editors/registry/contract'
import { KclConnectionStatus } from '@src/lib/kcl/modeling/KclConnectionStatus'
import type { BindGeometry } from '@src/lib/kcl/registry/geometry'

const StepViewer = lazy(() => import('@src/lib/cam/StepViewer'))
type Props = EditorAreaProps<{
  bindGeometry: BindGeometry
  cam: CamExecutor
  viewport: ViewportServices
}>
type Geometry = Exclude<ReturnType<BindGeometry>, Error>

export function CamArea({ editor, context, active }: Props) {
  useSignals()
  if (!active) return null
  const src = editor.src.value
  return (
    <div className="relative h-full w-full overflow-auto bg-default">
      <Suspense fallback={<p role="status">Loading STEP viewer…</p>}>
        {!src ? (
          <p>Open a STEP or KCL file to preview it.</p>
        ) : /\.kcl$/i.test(src) ? (
          <KclPreview editor={editor} {...context} />
        ) : (
          <StepViewer
            source={editor.contents.value}
            cam={context.cam}
            viewport={context.viewport}
          />
        )}
      </Suspense>
    </div>
  )
}

// Only mounted KCL previews need an engine connection. A rename can change
// the source format without replacing the Editor or its Area binding.
function KclPreview({
  editor,
  bindGeometry,
  cam,
  viewport,
}: Pick<Props, 'editor'> & Props['context']) {
  const [geometry, setGeometry] = useState<Geometry | Error>()
  useEffect(() => {
    const owner = createEditorCleanup()
    try {
      setGeometry(bindGeometry({ editor, onDispose: owner.onDispose }))
    } catch (error) {
      owner.dispose()
      setGeometry(error instanceof Error ? error : new Error(String(error)))
    }
    return owner.dispose
  }, [editor, bindGeometry])
  if (!geometry) return <p role="status">Preparing KCL…</p>
  if (geometry instanceof Error) return <p role="alert">{geometry.message}</p>
  return <GeometryPreview cam={cam} viewport={viewport} {...geometry} />
}

function GeometryPreview({
  session,
  execution,
  cam,
  viewport,
}: Geometry & { cam: CamExecutor; viewport: ViewportServices }) {
  useSignals()
  const state = execution.value
  const resource = session.resource.value
  if (state.error) return <p role="alert">{state.error.message}</p>
  if (session.state.value.type !== 'ready')
    return <KclConnectionStatus session={session} />
  if (!resource || state.running) return <p role="status">Rendering KCL…</p>
  if (state.stale || !state.result)
    return <p>Render KCL to update the STEP preview.</p>
  return (
    <StepViewer
      cam={cam}
      viewport={viewport}
      source={resource.runtime.exportModel}
      revision={state.result}
    />
  )
}
