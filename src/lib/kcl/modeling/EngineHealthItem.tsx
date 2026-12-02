import { useState } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import { networkHealthStatusItem } from '@src/components/NetworkHealthIndicator'
import { StatusBarPopoverItem } from '@src/components/StatusBar/StatusBar'
import type { ReadonlySignal } from '@preact/signals-core'
import type { ModelingSceneAccess } from '@src/lib/kcl/registry/contract'

type HealthScene = Pick<ModelingSceneAccess, 'engineHealth' | 'presentation'>

/** The scene owns diagnostics, so replacing a connection replaces the displayed health too. */
export function EngineHealthItem({
  context,
}: {
  context: { session: { resource: ReadonlySignal<HealthScene | undefined> } }
}) {
  useSignals()
  const scene = context.session.resource.value
  return scene ? <SceneEngineHealth scene={scene} /> : null
}
function SceneEngineHealth({ scene }: { scene: HealthScene }) {
  useSignals()
  const [hasCopied, setHasCopied] = useState(false)
  const item = networkHealthStatusItem(
    { ...scene.engineHealth.value, hasCopied, setHasCopied },
    'Engine health',
    scene.presentation === 'streamed'
  )
  return <StatusBarPopoverItem {...item} position="left" />
}
