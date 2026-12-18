import { StatusBarTextItem } from '@src/lib/statusBar/StatusBar'
import { engineExecutionStatusItem } from '@src/lib/engineConnection/executionIndicator/statusItem'
import type { ModelingViewContext } from '@src/lib/kcl/registry/contract'
import { useSignals } from '@preact/signals-react/runtime'
import { ScreenshotStatusBarItemView } from '@src/registry/extensions/engineScene/ScreenshotStatusBarItemView'
import { MeasurementStatusBarItemView } from '@src/registry/extensions/engineScene/MeasurementToolView'
import { PhysicalAnalysisStatusBarItemView } from '@src/registry/extensions/engineScene/physicalAnalysis/PhysicalAnalysisToolView'
import { SelectionFilterControlsView } from '@src/registry/extensions/engineScene/SelectionFilterControlsView'
import { SelectionReferenceList } from '@src/components/SelectionReferenceList'
import { Suspense } from 'react'
import { SelectionStatusBarItem } from '@src/components/SelectionStatusBarItem'
import { UnitsMenuView } from '@src/components/UnitsMenuView'
import { defaultStatusBarItemClassNames } from '@src/lib/statusBar/StatusBar'
import { viewSceneToolsHost } from '@src/lib/kcl/modeling/sceneToolsHost'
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
  const references = context.interactions.active.value?.selectionReferences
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
          ...(count
            ? [
                {
                  id: 'selection-references',
                  component: () =>
                    references ? (
                      <Suspense
                        fallback={
                          <div className="p-2 text-xs">
                            Resolving selection references...
                          </div>
                        }
                      >
                        <SelectionReferenceList
                          host={references.host}
                          wasmPromise={context.wasm}
                          selections={references.selections.value}
                          setSelections={references.setSelections}
                        />
                      </Suspense>
                    ) : (
                      <div className="p-2 text-xs">
                        {label ?? `${count} selected`}
                      </div>
                    ),
                },
              ]
            : []),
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
      disabled={context.executor.editor.readOnly.value || !host.idle}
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
