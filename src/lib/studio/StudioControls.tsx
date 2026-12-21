import { useSignals } from '@preact/signals-react/runtime'
import type { ReadonlySignal } from '@preact/signals-core'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import type { ModelingViewContext } from '@src/lib/kcl/registry/contract'
import { lighting, type Lighting } from '@src/lib/studio/lighting'
import type { Studio } from '@src/lib/studio/studio'
import { reportRejection } from '@src/lib/trap'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import type { WorkspaceSelection } from '@src/lib/workspaces/tabs'
import { useEffect, useState } from 'react'
import styles from './studio.module.css'

export function StudioControls({
  context,
  selection,
  studio,
  rendering,
  save,
}: {
  context: ModelingViewContext
  selection: WorkspaceSelection
  studio: Studio
  rendering: ReadonlySignal<string | undefined>
  save: () => Promise<void>
}) {
  useSignals()
  const workspace = selection.value
  const current = workspace?.workspace.id
  const preview = current === 'rendering'
  const preset = preview ? studio.lighting.value : undefined
  const scene = context.session.resource.value
  const busy = context.interactions.busy.value
  const [ready, setReady] = useState(false)
  useEffect(() => {
    setReady(false)
    if ((!preset && current !== 'modeling') || busy || !scene) return
    const renderer = context.localRenderer
    if (renderer) return studio.watch(renderer, preset, setReady)
  }, [context, current, preset, busy, scene, studio])

  if (!workspace || (!preview && (current !== 'modeling' || !ready)))
    return null
  const target = preview ? 'modeling' : 'rendering'
  const label = preview ? 'Back to Modeling' : 'Rendering'
  const saving = !!rendering.value
  const canTrace =
    preview && ready && !!context.localRenderer?.getStudioView()?.device
  const reason =
    scene?.presentation !== 'local'
      ? 'Enable local rendering to preview and save renders.'
      : !ready
        ? 'Wait for a solid model to load.'
        : undefined
  return (
    <AreaMenu>
      <ActionButton
        Element="button"
        variant={preview ? 'ghost' : 'secondary'}
        size="sm"
        aria-label={label}
        title={label}
        onClick={() => {
          Promise.resolve(workspace.select(target)).catch(reportRejection)
        }}
      >
        <CustomIcon name={preview ? 'arrowLeft' : 'camera'} aria-hidden />
        <span className={styles.label}>{label}</span>
      </ActionButton>
      {preview && (
        <div className="mx-2 flex items-center gap-3 border-l b-4 pl-3 text-xs">
          <label className="flex items-center gap-1.5">
            <span className={styles.label}>Lighting</span>
            <select
              aria-label="Lighting"
              className="h-7 rounded-md border b-4 bg-default px-2 text-xs text-default"
              value={preset}
              disabled={saving}
              onChange={(event) => {
                studio.lighting.value = event.currentTarget.value as Lighting
              }}
            >
              {Object.keys(lighting).map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
          <label
            className="flex items-center gap-1.5 whitespace-nowrap"
            title={
              reason ??
              (canTrace
                ? 'Use path tracing for the saved PNG. The preview stays real-time.'
                : 'Path tracing requires WebGPU.')
            }
          >
            <input
              type="checkbox"
              className="m-0 h-3.5 w-3.5 accent-primary"
              checked={canTrace && studio.pathTracing.value}
              disabled={!canTrace || saving}
              onChange={(event) => {
                studio.pathTracing.value = event.currentTarget.checked
              }}
            />
            Path tracing
          </label>
        </div>
      )}
      {preview && (
        <ActionButton
          Element="button"
          variant="primary"
          className="ml-1"
          size="sm"
          aria-label="Save Render"
          aria-busy={saving}
          title={reason ?? 'Save a 5K PNG of this view'}
          disabled={!!reason || saving}
          onClick={() => {
            save().catch(reportRejection)
          }}
        >
          <CustomIcon name="download" aria-hidden />
          <span className={styles.label}>
            {saving ? 'Rendering...' : 'Save Render'}
          </span>
        </ActionButton>
      )}
    </AreaMenu>
  )
}
