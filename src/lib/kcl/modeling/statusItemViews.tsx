import { StatusBarTextItem } from '@src/lib/statusBar/StatusBar'
import { engineExecutionStatusItem } from '@src/lib/engineConnection/executionIndicator/statusItem'
import type { ModelingViewContext } from '@src/lib/kcl/registry/contract'
import { useSignals } from '@preact/signals-react/runtime'
import { ScreenshotStatusBarItemView } from '@src/lib/viewportScreenshot/ScreenshotStatusBarItemView'
import { MeasurementStatusBarItemView } from '@src/registry/extensions/engineScene/MeasurementToolView'
import {
  PhysicalAnalysisRunFailedContext,
  PhysicalAnalysisStatusBarItemView,
} from '@src/registry/extensions/engineScene/physicalAnalysis/PhysicalAnalysisToolView'
import { SelectionFilterControlsView } from '@src/registry/extensions/engineScene/SelectionFilterControlsView'
import { SelectionStatusBarItem } from '@src/components/SelectionStatusBarItem'
import { UnitsMenuView } from '@src/components/UnitsMenuView'
import { defaultStatusBarItemClassNames } from '@src/lib/statusBar/StatusBar'
import { useSceneToolsHost } from '@src/lib/kcl/modeling/sceneToolsHost'
import { getSelectionTypeDisplayText } from '@src/lib/selections'
import { setViewFileUnits } from '@src/lib/kcl/modeling/viewCommands'
import { isErr, reportRejection } from '@src/lib/trap'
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
  const host = useSceneToolsHost(context)
  return <MeasurementStatusBarItemView host={host} />
}
export function PhysicalAnalysisItem({
  context,
}: {
  context: ModelingViewContext
}) {
  useSignals()
  const host = useSceneToolsHost(context)
  const execution = context.viewExecution.state.value
  const interaction = context.interactions.active.value
  const runFailed =
    !!execution.error &&
    !execution.running &&
    !context.interactions.busy.value &&
    (!interaction || interaction.id === 'kcl.modeling')
  return (
    <PhysicalAnalysisRunFailedContext.Provider value={runFailed}>
      <PhysicalAnalysisStatusBarItemView host={host} />
    </PhysicalAnalysisRunFailedContext.Provider>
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
  const host = useSceneToolsHost(context)
  const scene = context.session.resource.value
  const active = context.selection
  const count = active.items.value.length
  const sketch = active.items.value.some((item) => item.kind === 'sketch')
  const ast = scene?.runtime.ast.value
  const allCompositeSolids =
    count > 0 &&
    active.items.value.every(
      (item) =>
        item.kind === 'model' &&
        item.value.reference.type === 'solid3d' &&
        host.artifactGraph.get(item.value.reference.solid3d_id)?.type ===
          'compositeSolid'
    )
  const label = sketch
    ? `${count} sketch ${count === 1 ? 'entity' : 'entities'} selected`
    : allCompositeSolids
      ? `${count} ${count === 1 ? 'body' : 'bodies'}`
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
  const host = useSceneToolsHost(context)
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
  if (
    projectBar &&
    error &&
    error === context.viewExecution.state.value.error &&
    context.viewExecution.state.value.failedSources
  )
    return null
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
