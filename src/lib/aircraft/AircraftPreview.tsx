import { useSignals } from '@preact/signals-react/runtime'
import { useLayoutEffect, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { DoubleSide, MeshMatcapMaterial } from 'three'
import { previewGeometry } from '@src/lib/aircraft/previewGeometry'
import type { Aircraft } from '@src/lib/aircraft/design'
import type { ModelingViewContext } from '@src/lib/kcl/registry/contract'
import { getViewportBackgroundColor } from '@src/lib/settings/viewportRendering'

export type AircraftViews = () => ModelingViewContext[]

export function AircraftPreview({
  views,
  design,
  frame,
  committed,
  clear,
}: {
  views: AircraftViews
  design: Aircraft
  frame: boolean
  committed: boolean
  clear: () => void
}) {
  useSignals()
  const targets = views()
  const running = targets.some((view) => view.viewExecution.state.value.running)
  // Automatic rendering starts in a microtask. Keep the last shape through
  // execution, but clear it on manual render, failure or view closure too.
  useLayoutEffect(() => {
    if (!committed || running) return
    const id = requestAnimationFrame(clear)
    return () => cancelAnimationFrame(id)
  }, [committed, running, clear])
  const geometry = useMemo(
    () => previewGeometry(design, frame),
    [design, frame]
  )
  const material = useMemo(
    () => new MeshMatcapMaterial({ side: DoubleSide, vertexColors: true }),
    []
  )
  useLayoutEffect(() => () => geometry.dispose(), [geometry])
  useLayoutEffect(() => () => material.dispose(), [material])
  const scenes = targets.flatMap((view) => {
    const scene = view.session.resource.value
    return scene?.attachPreviewMesh ? [scene] : []
  })
  useLayoutEffect(() => {
    const detach = scenes.map((scene) =>
      scene.attachPreviewMesh?.(geometry, material)
    )
    return () => {
      for (const remove of detach) remove?.()
    }
  }, [scenes, geometry, material])
  return scenes.map((scene, i) => {
    const { theme, viewportRendering } = scene.preferences.appearance.value
    const { r, g, b } = getViewportBackgroundColor(theme, viewportRendering)
    return createPortal(
      <div
        className="pointer-events-none absolute inset-0 z-[1]"
        style={{ backgroundColor: `rgb(${r * 255} ${g * 255} ${b * 255})` }}
      >
        <span className="absolute bottom-3 left-3 text-xs text-2">
          Aircraft preview
        </span>
      </div>,
      scene.element,
      String(i)
    )
  })
}
