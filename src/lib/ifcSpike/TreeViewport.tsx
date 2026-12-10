import { useEffect, useRef } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import { LocalWebGPUSceneView } from '@src/clientSideScene/localRenderer/LocalWebGPUSceneView'
import { KclConnectionStatus } from '@src/lib/kcl/modeling/KclConnectionStatus'
import { KclViewControls } from '@src/lib/kcl/modeling/KclViewControls'
import type { TreeViewer } from '@src/lib/ifcSpike/scene'

const hiddenPlanes = { xy: false, xz: false, yz: false }
export function TreeViewport({ viewer }: { viewer: TreeViewer }) {
  useSignals()
  const target = useRef<HTMLDivElement>(null)
  const container = useRef<HTMLDivElement>(null)
  const { session } = viewer
  const scene = session.resource.value
  const appearance = scene?.preferences.localRenderer.value
  const output = viewer.execution.state.value
  const error = output.error ?? viewer.selection.error.value
  useEffect(() => {
    if (container.current) return session.attach(container.current)
  }, [session])
  return (
    <div ref={target} className="relative h-full w-full overflow-hidden">
      <div ref={container} className="absolute inset-0" />
      {scene?.localHost && appearance && (
        <LocalWebGPUSceneView
          host={scene.localHost}
          theme={appearance.theme}
          enableSSAO={appearance.enableSSAO}
          shouldHighlightEdges={appearance.highlightEdges}
          fixedSizeGrid={appearance.fixedSizeGrid}
          backfaceColor={appearance.backfaceColor}
          pickingEnabled={scene.selection.pickingEnabled.value}
          defaultPlaneVisibility={hiddenPlanes}
        />
      )}
      {scene && <KclViewControls resource={scene} target={target} />}
      <KclConnectionStatus session={session} />
      {session.state.value.type === 'ready' && (error || output.running) && (
        <p
          role={error ? 'alert' : 'status'}
          className="absolute bottom-4 left-4 rounded bg-2 p-2 text-sm"
        >
          {error?.message ?? 'Rendering model…'}
        </p>
      )}
    </div>
  )
}
