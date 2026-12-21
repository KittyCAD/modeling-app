import { Popover } from '@headlessui/react'
import {
  backgrounds,
  finishes,
  isUnstyled,
  type Appearance,
} from '@src/lib/studio/appearance'
import { useSignals } from '@preact/signals-react/runtime'
import type { ReadonlySignal } from '@preact/signals-core'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import type { ModelingViewContext } from '@src/lib/kcl/registry/contract'
import { lighting, type Lighting } from '@src/lib/studio/lighting'
import {
  defaultSize,
  resolutionError,
  type Studio,
  type StudioRenderer,
} from '@src/lib/studio/studio'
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
  const preset = preview ? studio.appearance.value : undefined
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
  const renderer = context.localRenderer
  const device =
    preview && ready ? renderer?.getStudioView()?.device : undefined
  const size = studio.resolution.value
  const invalid = size && resolutionError(size, device)
  const reason =
    scene?.presentation !== 'local'
      ? 'Enable local rendering to preview and save renders.'
      : !ready
        ? 'Wait for a solid model to load.'
        : invalid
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
        <div className="mx-2 flex items-center gap-3 border-l b-4 pl-3 text-xs text-default">
          <label className="flex items-center gap-1.5">
            <span className={styles.label}>Lighting</span>
            <select
              aria-label="Lighting"
              className="h-7 rounded-md border b-4 bg-default px-2 text-xs text-default"
              value={preset?.lighting}
              disabled={saving}
              onChange={(event) => {
                studio.appearance.value = {
                  ...studio.appearance.value,
                  lighting: event.currentTarget.value as Lighting,
                }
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
              (device
                ? 'Use path tracing for the saved PNG. The preview stays real-time.'
                : 'Path tracing requires WebGPU.')
            }
          >
            <input
              type="checkbox"
              className="m-0 h-3.5 w-3.5 accent-primary"
              checked={!!device && studio.pathTracing.value}
              disabled={!device || saving}
              onChange={(event) => {
                studio.pathTracing.value = event.currentTarget.checked
              }}
            />
            Path tracing
          </label>
          {renderer && (
            <Popover className="flex">
              <Popover.Button
                aria-label="Render settings"
                title={invalid ?? 'Background, material and resolution'}
                className="m-0 flex h-7 items-center gap-1 rounded-md border b-4 bg-default px-2 text-xs text-default hover:bg-3 ui-open:bg-3"
              >
                <CustomIcon name="settings" aria-hidden className="size-4" />
                <span className={styles.label}>Render settings</span>
              </Popover.Button>
              <Popover.Panel
                className={`absolute right-2 top-10 z-30 overflow-auto rounded-lg border b-4 bg-default p-3 text-xs text-default shadow-lg ${styles.settings}`}
              >
                <RenderSettings
                  studio={studio}
                  renderer={renderer}
                  disabled={saving || !ready}
                />
              </Popover.Panel>
            </Popover>
          )}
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
          title={reason ?? 'Save a PNG of this view'}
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

function RenderSettings({
  studio,
  renderer,
  disabled,
}: {
  studio: Studio
  renderer: StudioRenderer
  disabled: boolean
}) {
  useSignals()
  const appearance = studio.appearance.value
  const view = renderer.getStudioView()
  const unstyled = view?.faces.some((face) => isUnstyled(face.material))
  const custom = studio.resolution.value
  const size = custom ?? (view && defaultSize(view))
  const error = size && resolutionError(size, view?.device)
  return (
    <fieldset
      className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0"
      disabled={disabled}
    >
      <label className="flex items-center justify-between gap-2">
        Background
        <select
          className={styles.field}
          value={appearance.background}
          onChange={(event) => {
            studio.appearance.value = {
              ...appearance,
              background: event.currentTarget.value as Appearance['background'],
            }
          }}
        >
          {Object.keys(backgrounds).map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </label>
      <div>
        <label className="flex items-center justify-between gap-2">
          Material
          <select
            className={styles.field}
            disabled={!unstyled}
            value={unstyled ? appearance.material : ''}
            onChange={(event) => {
              studio.appearance.value = {
                ...appearance,
                material: event.currentTarget.value as Appearance['material'],
              }
            }}
          >
            {!unstyled && <option value="">Model finishes</option>}
            {Object.keys(finishes).map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
        <p className="mt-1 text-2">
          {unstyled
            ? 'Applies only to parts without a custom finish.'
            : 'All parts already have a custom finish.'}
        </p>
      </div>
      {size && (
        <div className="border-t b-4 pt-2">
          <div className="mb-2 flex items-center justify-between">
            <span>PNG resolution (px)</span>
            <button
              type="button"
              className="m-0 border-0 bg-transparent p-0 text-xs text-primary disabled:text-2"
              disabled={!custom}
              onClick={() => {
                studio.resolution.value = undefined
              }}
            >
              {custom ? 'Reset to 5K' : 'Auto · 5K'}
            </button>
          </div>
          <div className="flex items-end gap-2">
            {(['width', 'height'] as const).map((axis) => (
              <label key={axis} className="flex min-w-0 flex-1 flex-col gap-1">
                {axis === 'width' ? 'Width' : 'Height'}
                <input
                  type="number"
                  className={`${styles.field} border b-4 bg-2 text-default`}
                  min={1}
                  max={8192}
                  step={1}
                  value={Number.isFinite(size[axis]) ? size[axis] : ''}
                  aria-invalid={!!error}
                  onChange={(event) => {
                    studio.resolution.value = {
                      ...size,
                      [axis]: event.currentTarget.valueAsNumber,
                    }
                  }}
                />
              </label>
            ))}
          </div>
          {error && (
            <p
              role="alert"
              className="mt-1 text-destroy-60 dark:text-destroy-40"
            >
              {error}
            </p>
          )}
        </div>
      )}
    </fieldset>
  )
}
