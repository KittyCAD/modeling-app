import { StatusBarTextItem } from '@src/lib/statusBar/StatusBar'
import { engineExecutionStatusItem } from '@src/lib/engineConnection/executionIndicator/statusItem'
import type { ModelingViewContext } from '@src/lib/kcl/registry/contract'
import { useSignals } from '@preact/signals-react/runtime'
import { ScreenshotStatusBarItemView } from '@src/lib/viewportScreenshot/ScreenshotStatusBarItemView'
import { MeasurementStatusBarItemView } from '@src/registry/extensions/engineScene/MeasurementToolView'
import { PhysicalAnalysisStatusBarItemView } from '@src/registry/extensions/engineScene/physicalAnalysis/PhysicalAnalysisToolView'
import { SelectionFilterControlsView } from '@src/registry/extensions/engineScene/SelectionFilterControlsView'
import { SelectionStatusBarItem } from '@src/components/SelectionStatusBarItem'
import { CustomIcon } from '@src/components/CustomIcon'
import Tooltip from '@src/components/Tooltip'
import { UnitsMenuView } from '@src/components/UnitsMenuView'
import { defaultStatusBarItemClassNames } from '@src/lib/statusBar/StatusBar'
import { viewSceneToolsHost } from '@src/lib/kcl/modeling/sceneToolsHost'
import { getSelectionTypeDisplayText } from '@src/lib/selections'
import { setViewFileUnits } from '@src/lib/kcl/modeling/viewCommands'
import { isErr, reportRejection } from '@src/lib/trap'
import { Fragment, useEffect, useId, useState } from 'react'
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
    <div className="flex" data-scene-selection aria-label="Scene selection">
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
  const controlClass =
    defaultStatusBarItemClassNames +
    ' bg-transparent cursor-pointer disabled:cursor-default'
  return (
    <>
      <select
        aria-label="Geometry execution mode"
        title="Choose an execution mode for this tab. Your choice is used after reload."
        className={controlClass}
        disabled={disabled}
        value={control.preferred.value}
        onChange={(event) => {
          const value = event.currentTarget.value
          if (value === 'implicit' || value === 'brep') {
            control.switchTo(value)
          }
        }}
      >
        <option value="implicit">Implicit</option>
        <option value="brep">B-rep</option>
      </select>
      {(handedOff || fallback) && (
        <button
          type="button"
          className={controlClass}
          disabled={disabled}
          title={
            handedOff
              ? 'Editing the background B-rep result. Click to rerun in Implicit.'
              : 'Implicit execution was unavailable. Click to retry Implicit.'
          }
          onClick={() => control.switchTo('implicit')}
        >
          {handedOff ? 'B-rep (handoff)' : 'B-rep (fallback)'}
        </button>
      )}
    </>
  )
}

export function FirstFrameItem({ context }: { context: ModelingViewContext }) {
  useSignals()
  const tooltipId = useId()
  const run = context.session.resource.value?.localHost?.firstFrame?.value
  const [now, setNow] = useState(() => performance.now())
  useEffect(() => {
    if (!run || (run.elapsedMs != null && run.nativeHandoffMs !== null)) return
    const tick = () => setNow(performance.now())
    tick()
    const id = setInterval(tick, 100)
    return () => clearInterval(id)
  }, [run])
  if (!run) return null
  const elapsed = Math.max(0, now - run.started)
  const seconds = (ms: number) => `${(ms / 1000).toFixed(2)} s`
  const firstFrameLabel = run.elapsedMs == null ? 'Rendering' : 'First frame'
  const handoffPending = run.nativeHandoffMs === null
  const handoffLabel = handoffPending ? 'Waiting for B-rep' : 'B-rep handoff'
  /* eslint-disable jsx-a11y/no-noninteractive-tabindex -- Timing details open on focus as well as hover. */
  return (
    <div
      className="flex items-center"
      tabIndex={0}
      aria-describedby={tooltipId}
    >
      <span
        data-testid="first-frame-time"
        className={
          defaultStatusBarItemClassNames + ' tabular-nums whitespace-nowrap'
        }
      >
        {run.mode === 'implicit' ? 'Implicit' : 'B-rep'} ·{' '}
        {run.partialMs != null && `Partial ${seconds(run.partialMs)} · `}
        {firstFrameLabel} {seconds(run.elapsedMs ?? elapsed)}
      </span>
      {run.nativeHandoffMs !== undefined && (
        <span
          data-testid="native-handoff-time"
          className={
            defaultStatusBarItemClassNames + ' tabular-nums whitespace-nowrap'
          }
        >
          {handoffLabel} {seconds(run.nativeHandoffMs ?? elapsed)}
        </span>
      )}
      <Tooltip id={tooltipId} position="top-right" keepInViewport>
        <dl className="grid grid-cols-[auto_auto] gap-x-4 text-left tabular-nums">
          <dt className="col-span-2 font-medium">Time from KCL start</dt>
          {run.partialMs != null && (
            <>
              <dt>Partial B-rep</dt>
              <dd className="text-right">{seconds(run.partialMs)}</dd>
            </>
          )}
          <dt>{firstFrameLabel}</dt>
          <dd className="text-right">{seconds(run.elapsedMs ?? elapsed)}</dd>
          {run.meshRefinements?.map(({ detail, elapsedMs }) => (
            <Fragment key={detail}>
              <dt>{detail}-cell mesh</dt>
              <dd className="text-right">{seconds(elapsedMs)}</dd>
            </Fragment>
          ))}
          {run.nativeHandoffMs !== undefined && (
            <>
              <dt className="flex items-center gap-1">
                B-rep handoff
                {handoffPending && (
                  <CustomIcon
                    name="loading"
                    aria-label="B-rep handoff in progress"
                    className="size-4 motion-safe:animate-spin"
                  />
                )}
              </dt>
              <dd className="text-right">
                {seconds(run.nativeHandoffMs ?? elapsed)}
              </dd>
            </>
          )}
        </dl>
      </Tooltip>
    </div>
  )
  /* eslint-enable jsx-a11y/no-noninteractive-tabindex */
}

export function ExecutionItem({
  context,
  projectBar,
}: {
  context: ModelingViewContext
  projectBar?: boolean
}) {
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
  if (!item) return null
  const elapsed = scene?.runtime.executionElapsedMs.value
  if (
    projectBar &&
    scene &&
    !scene.runtime.executing.value &&
    elapsed != null
  ) {
    return (
      <StatusBarTextItem
        {...item}
        label={
          elapsed < 1000
            ? Math.round(elapsed) + ' ms'
            : (elapsed / 1000).toFixed(1) + ' s'
        }
        hideLabel={false}
        className="border-l b-4 tabular-nums [&_svg]:text-succeed-60 dark:[&_svg]:text-succeed-40"
        tooltipPosition="bottom-left"
      />
    )
  }
  return (
    <StatusBarTextItem
      {...item}
      tooltipPosition={projectBar ? 'bottom-left' : 'top-right'}
    />
  )
}
