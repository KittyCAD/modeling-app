import { StatusBarTextItem } from '@src/lib/statusBar/StatusBar'
import { engineExecutionStatusItem } from '@src/lib/engineConnection/executionIndicator/statusItem'
import type { ModelingViewContext } from '@src/lib/kcl/registry/contract'
import { useSignals } from '@preact/signals-react/runtime'
import { ScreenshotStatusBarItemView } from '@src/registry/extensions/engineScene/ScreenshotStatusBarItemView'
import { MeasurementStatusBarItemView } from '@src/registry/extensions/engineScene/MeasurementToolView'
import { PhysicalAnalysisStatusBarItemView } from '@src/registry/extensions/engineScene/physicalAnalysis/PhysicalAnalysisToolView'
import { SelectionFilterControlsView } from '@src/registry/extensions/engineScene/SelectionFilterControlsView'
import { SelectionStatusBarItem } from '@src/components/SelectionStatusBarItem'
import { UnitsMenuView } from '@src/components/UnitsMenuView'
import { defaultStatusBarItemClassNames } from '@src/lib/statusBar/StatusBar'
import { viewSceneToolsHost } from '@src/lib/kcl/modeling/sceneToolsHost'
import { getSelectionTypeDisplayText } from '@src/lib/selections'
import { setViewFileUnits } from '@src/lib/kcl/modeling/viewCommands'
import { isErr, reportRejection } from '@src/lib/trap'
import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'

export function ScreenshotItem({ context }: { context: ModelingViewContext }) {
  useSignals()
  const scene = context.session.resource.value
  return (
    <ScreenshotStatusBarItemView
      fileOperations={context.fileOperations}
      screenshot={{ capture: () => scene?.captureScreenshot() ?? '' }}
      disabled={!scene?.selection.model.value}
    />
  )
}
export function MeasurementItem({ context }: { context: ModelingViewContext }) {
  useSignals()
  return <MeasurementStatusBarItemView host={viewSceneToolsHost(context)} />
}
export function PhysicalAnalysisItem({
  context,
}: {
  context: ModelingViewContext
}) {
  useSignals()
  return (
    <PhysicalAnalysisStatusBarItemView host={viewSceneToolsHost(context)} />
  )
}
export function FilterItem({ context }: { context: ModelingViewContext }) {
  useSignals()
  const selection = context.session.resource.value?.selection
  return (
    <SelectionFilterControlsView
      filter={selection?.filter.value ?? []}
      disabled={!selection?.pickingEnabled.value || selection.dialogOpen.value}
      onChange={(filter) => {
        const error = selection?.setFilter(filter)
        if (isErr(error)) toast.error(error.message)
      }}
    />
  )
}
export function SelectionItem({ context }: { context: ModelingViewContext }) {
  useSignals()
  const host = viewSceneToolsHost(context)
  const scene = context.session.resource.value
  const active = context.selection
  const count = active.items.value.length
  const sketch = active.items.value.some((item) => item.kind === 'sketch')
  const ast = scene?.runtime.ast.value
  const label = sketch
    ? `${count} sketch ${count === 1 ? 'entity' : 'entities'} selected`
    : ast
      ? getSelectionTypeDisplayText(ast, host.selections, host.artifactGraph)
      : count
        ? `${count} selected`
        : null
  return (
    <div className="flex" aria-label="Scene selection">
      <SelectionStatusBarItem
        label={label ?? 'No selection'}
        popoverSections={[
          {
            id: 'clear-selection',
            component: () => (
              <button
                type="button"
                className={defaultStatusBarItemClassNames}
                disabled={!active.canClear.value}
                onClick={active.clear}
              >
                Clear selection
              </button>
            ),
          },
        ]}
      />
    </div>
  )
}
export function UnitsItem({ context }: { context: ModelingViewContext }) {
  useSignals()
  const host = viewSceneToolsHost(context)
  return (
    <UnitsMenuView
      currentUnit={host.unit}
      disabled={
        context.preview?.value ||
        context.executor.editor.readOnly.value ||
        !host.idle
      }
      onUnitChange={(unit) => {
        setViewFileUnits(context, unit)
          .then((error) => {
            if (isErr(error)) toast.error(error.message)
            else toast.success(`Updated per-file units to ${unit}.`)
          })
          .catch(reportRejection)
      }}
    />
  )
}

export function GeometryModeItem({
  context,
}: {
  context: ModelingViewContext
}) {
  useSignals()
  const control = context.geometryMode
  const active = control?.active()
  if (!control || !active) {
    return null
  }
  const handedOff = active === 'brep' && control.hasNativeHandoff?.()
  const fallback =
    active === 'brep' && control.preferred.value === 'implicit' && !handedOff
  const disabled =
    context.viewExecution.state.value.running ||
    context.session.resource.value?.runtime.executing.value ||
    context.interactions.busy.value ||
    context.interactions.active.value?.id !== 'kcl.modeling'
  return (
    <select
      aria-label="Geometry execution mode"
      title={
        handedOff
          ? 'This view is editing the B-rep result from background execution. Choose Implicit to start a new preview.'
          : fallback
            ? 'Implicit execution was unavailable. The engine is using B-rep. Choose Implicit to retry.'
            : 'Switch geometry engine and rerun this file. New files in this tab use your choice.'
      }
      className={
        defaultStatusBarItemClassNames +
        ' bg-transparent cursor-pointer disabled:cursor-default'
      }
      disabled={disabled}
      value={handedOff ? 'handoff' : fallback ? 'fallback' : active}
      onChange={(event) => {
        const value = event.currentTarget.value
        if (value === 'implicit' || value === 'brep') {
          control.switchTo(value)
        }
      }}
    >
      {handedOff && (
        <option disabled value="handoff">
          B-rep (handoff)
        </option>
      )}
      {fallback && (
        <option disabled value="fallback">
          B-rep (fallback)
        </option>
      )}
      <option value="implicit">Implicit</option>
      <option value="brep">B-rep</option>
    </select>
  )
}

export function FirstFrameItem({ context }: { context: ModelingViewContext }) {
  useSignals()
  const run = context.session.resource.value?.localHost?.firstFrame?.value
  const [now, setNow] = useState(() => performance.now())
  useEffect(() => {
    if (!run || run.elapsedMs != null) return
    const tick = () => setNow(performance.now())
    tick()
    const id = setInterval(tick, 100)
    return () => clearInterval(id)
  }, [run])
  if (!run) return null
  const seconds = (run.elapsedMs ?? Math.max(0, now - run.started)) / 1000
  return (
    <span
      data-testid="first-frame-time"
      className={
        defaultStatusBarItemClassNames + ' tabular-nums whitespace-nowrap'
      }
      title="KCL start to the first frame of the whole model, including export, transfer and rendering. Partial marks the earliest in-progress geometry. Excludes connection setup, later refinement and native handoff."
    >
      {run.mode === 'implicit' ? 'Implicit' : 'B-rep'} ·{' '}
      {run.partialMs != null &&
        `Partial ${(run.partialMs / 1000).toFixed(2)} s · `}
      {run.elapsedMs == null ? 'Rendering' : 'First frame'} {seconds.toFixed(2)}{' '}
      s
    </span>
  )
}

export function ExecutionItem({ context }: { context: ModelingViewContext }) {
  useSignals()
  const state = context.session.state.value
  const scene = context.session.resource.value
  const error =
    state.type === 'error'
      ? state.error
      : (context.behaviorError.value ??
        scene?.selection.error.value ??
        context.viewExecution.state.value.error)
  if (error)
    return (
      <span
        className={`${defaultStatusBarItemClassNames} min-w-0 max-w-[30vw]`}
        role="status"
        aria-label={error.message}
        title={error.message}
      >
        <span className="truncate">{error.message}</span>
      </span>
    )
  const pass = scene?.localHost?.meshPass?.value
  if (pass != null) {
    return (
      <StatusBarTextItem
        id="implicit-meshing"
        data-testid="implicit-meshing-status"
        element="text"
        icon="loading"
        label={`Meshing · ${pass}`}
        className="tabular-nums whitespace-nowrap"
        toolTip={{
          children: `Building the ${pass}-cell preview. Resolution varies by part.`,
        }}
        tooltipPosition="top-right"
      />
    )
  }
  const item = engineExecutionStatusItem(
    scene && {
      isExecuting: scene.runtime.executing,
      executionElapsedMs: scene.runtime.executionElapsedMs,
      getPendingCommandCount: () =>
        Object.keys(scene.commands.pendingCommands).length,
    }
  )
  return item && <StatusBarTextItem {...item} tooltipPosition="top-right" />
}
