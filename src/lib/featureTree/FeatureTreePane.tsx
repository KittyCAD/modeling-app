import type { Diagnostic } from '@codemirror/lint'
import type { EditorSelection } from '@codemirror/state'
import type { Operation, OpKclValue } from '@rust/kcl-lib/bindings/Operation'
import type { PlaneName } from '@rust/kcl-lib/bindings/PlaneName'
import { type ContextMenu, ContextMenuItem } from '@src/components/ContextMenu'
import type { CustomIconName } from '@src/components/CustomIcon'
import { CustomIcon } from '@src/components/CustomIcon'
import { selectSketchPlane } from '@src/hooks/useEngineConnectionSubscriptions'
import { useModelingContext } from '@src/hooks/useModelingContext'
import {
  findOperationArtifact,
  findOperationPlaneArtifact,
  isOffsetPlane,
} from '@src/lang/queryAst'
import { sourceRangeFromRust } from '@src/lang/sourceRange'
import { getArtifactFromRange } from '@src/lang/std/artifactGraph'
import { topLevelRange } from '@src/lang/util'
import {
  base64Decode,
  getAllOperations,
  ROOT_MODULE_ID,
  type SourceRange,
  type OperationsByModule,
} from '@src/lang/wasm'
import { useApp, useSingletons } from '@src/lib/boot'
import { selectCommand } from '@src/lib/commandUtils'
import { LEGACY_SKETCH_MODE_REMOVED_MESSAGE } from '@src/lib/constants'
import {
  buildOperationTree,
  findSameVisibleStdLibOperationAfterSourceChange,
  getOperationKey,
  getOperationTreeNodeKey,
  isOperationTreeBranch,
  type OperationTreeNode,
} from '@src/lib/featureTree/featureTreeOperationTree'
import {
  getOperationCalculatedDisplay,
  getOperationIcon,
  getOperationLabel,
  getOperationVariableName,
  getOpTypeLabel,
  getHideOperations,
  indexHideOperations,
  onHide,
  onUnhide,
  stdLibMap,
} from '@src/lib/operations'
import { getFileRoute } from '@src/lib/paths'
import { defaultPlaneNameToKcl } from '@src/lib/planes'
import { err, isErr, reportRejection } from '@src/lib/trap'
import { isArray, isOverlap, stripQuotes, uuidv4 } from '@src/lib/utils'
import type { ComponentProps, ReactNode } from 'react'
import {
  Fragment as ReactFragment,
  memo,
  use,
  useCallback,
  useMemo,
} from 'react'
import toast from 'react-hot-toast'

export { buildOperationTree } from '@src/lib/featureTree/featureTreeOperationTree'

import { Disclosure } from '@headlessui/react'
import { useSignals } from '@preact/signals-react/runtime'
import type { SceneEntities } from '@src/clientSideScene/sceneEntities'
import type { SceneInfra } from '@src/clientSideScene/sceneInfra'
import { LayoutPanel, LayoutPanelHeader } from '@src/components/layout/Panel'
import { RowItemWithIconMenuAndToggle } from '@src/components/RowItemWithIconMenuAndToggle'
import Tooltip from '@src/components/Tooltip'
import { VisibilityToggle } from '@src/components/VisibilityToggle'
import usePlatform from '@src/hooks/usePlatform'
import { sourceRangeToUtf16, toUtf16 } from '@src/lang/errors'
import {
  getUnrenderedChangesDisabledReason,
  shouldDisableModelingForUnrenderedChanges,
} from '@src/lib/automaticRendering'
import { browserSaveFile } from '@src/lib/browserSaveFile'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import { exportSketchToDxf } from '@src/lib/exportDxf'
import {
  type FeatureTreeVisibilityState,
  prepareEditCommand,
  resolveFeatureTreeVisibility,
  sendDeleteCommand,
  sendSelectionEvent,
} from '@src/lib/featureTree'
import {
  buildFeatureTreeModel,
  buildFeatureTreeBodies,
} from '@src/lib/featureTree/model'
import { BodyItem, type BodiesHost } from '@src/lib/featureTree/BodiesPane'
import {
  FeatureTree,
  FeatureTreeRow,
} from '@src/lib/sceneBrowser/FeatureTreeView'
import { browserOperationRows } from '@src/lib/sceneBrowser/rows'
import { FeatureTreeMenu } from '@src/lib/featureTree/FeatureTreeMenu'
import {
  type AreaTypeComponentProps,
  DefaultLayoutPaneID,
} from '@src/lib/layout'
import type RustContext from '@src/lib/rustContext'
import type { CommandBarActorType } from '@src/machines/commandBarMachine'
import {
  findKeymapItemForCommand,
  keymapKeystrokesDisplay,
  keymapScopesFacet,
  keymapService,
} from '@src/registry/contracts/keymap'
import { projectSession } from '@src/registry/contracts/projectSession'
import { APP_COMMAND_IDS } from '@src/registry/extensions/commands/appCommands'
// eslint-disable-next-line zds/no-react-router-hooks -- URL-state migration: feature-tree file opening (useNavigate).
import { useNavigate } from 'react-router-dom'

interface FeatureTreeSourceTarget {
  moduleId: number
  localRange: SourceRange
  importedRange: SourceRange
}

export interface FeatureTreeRowHost {
  fileOperations: Parameters<typeof exportSketchToDxf>[1]['fileOperations']
  revealSource: (target: FeatureTreeSourceTarget) => Promise<void>
  isOperationSelected?: (operation: Operation) => boolean
  openModeling?: () => void
}

type Singletons = ReturnType<typeof useSingletons>
type ModuleInstanceOperation = Extract<
  Operation,
  {
    type: 'ModuleInstance'
  }
>
type StdLibCallOperation = Extract<
  Operation,
  {
    type: 'StdLibCall'
  }
>
export type SystemDeps = Pick<Singletons, 'kclManager'> & {
  commandBarActor: CommandBarActorType
  sceneInfra: SceneInfra
  sceneEntitiesManager: SceneEntities
  rustContext: RustContext
}

// IMPORTANT: Edit after auto-fix is only correct if auto-fix doesn't change the
// operations. The migration can change the KCL, and we need to choose the
// correct operation to edit.
// `findSameVisibleStdLibOperationAfterSourceChange()` uses a heuristic, but it
// may fail since operations don't have an identity that persists across
// executions. Currently, we don't change the operations in an auto-fix, but
// this seems brittle.
const Z0006_AUTO_FIX_BEFORE_EDIT_OPERATION_NAMES = new Set([
  'fillet',
  'chamfer',
  'extrude',
  'revolve',
  'helix',
  // 'mirror3d', add in when edit from feature tree is supported
  'gdt::flatness',
  'gdt::straightness',
  'gdt::circularity',
  'gdt::cylindricity',
  'gdt::position',
  'gdt::profile',
  'gdt::profileLine',
  'gdt::profileSurface',
  'gdt::distance',
  'gdt::perpendicularity',
  'gdt::angularity',
  'gdt::concentricity',
  'gdt::symmetry',
  'gdt::runout',
  'gdt::parallelism',
  'gdt::annotation',
])

export function supportsZ0006AutoFixBeforeFeatureTreeEdit(
  operation: Operation
): boolean {
  return (
    operation.type === 'StdLibCall' &&
    Z0006_AUTO_FIX_BEFORE_EDIT_OPERATION_NAMES.has(operation.name)
  )
}

export function FeatureTreePane(props: AreaTypeComponentProps) {
  return (
    <LayoutPanel
      title={props.layout.label}
      id={`${props.layout.id}-pane`}
      className="border-none"
    >
      <LayoutPanelHeader
        id={props.layout.id}
        icon="model"
        title={props.layout.label}
        Menu={FeatureTreeMenu}
        onClose={() => {
          // Gotcha: because our layout system is a goofy first draft,
          // it doesn't know how to handle Splits as children of Panes very well,
          // so the onClose here needs to explicitly state the Split to close,
          // since this layout will be used in a Simple layout now.
          props.onClose?.('feature-tree')
        }}
      />
      <FeatureTreePaneContents />
    </LayoutPanel>
  )
}

export const FeatureTreePaneContents = memo(
  ({ browser }: { browser?: boolean }) => {
    useSignals()
    const app = useApp()
    const navigate = useNavigate()
    const { layout, commands, settings } = app
    const settingsValues = settings.useSettings()
    const platform = usePlatform()
    const keymap = app.registry.optional(keymapService)
    const unrenderedExecuteHotkeyLabel = keymapKeystrokesDisplay(
      keymap &&
        findKeymapItemForCommand(
          keymap.keymap.value,
          APP_COMMAND_IDS.editor.render,
          keymap.getCurrentScopes(),
          app.registry.observe(keymapScopesFacet).value
        )?.keystrokes,
      platform
    )
    const { kclManager } = useSingletons()
    const executionService =
      app.registry.optional(projectSession)?.executingEditor.value
    const { engineCommandManager, rustContext } = kclManager
    const {
      send: modelingSend,
      state: modelingState,
      actor: modelingActor,
    } = useModelingContext()
    const systemDeps: SystemDeps = useMemo(
      () => ({
        kclManager,
        sceneInfra: kclManager.sceneInfra,
        sceneEntitiesManager: kclManager.sceneEntitiesManager,
        rustContext,
        commandBarActor: commands.actor,
      }),
      [kclManager, rustContext, commands.actor]
    )

    const selectOperation = useCallback(
      (sourceRange: SourceRange) => {
        sendSelectionEvent({
          sourceRange,
          kclManager,
          modelingSend,
        })
      },
      [modelingSend, kclManager]
    )

    const project = app.project
    const revealSource = useCallback<FeatureTreeRowHost['revealSource']>(
      async ({ moduleId, localRange, importedRange }) => {
        const target = kclManager.execState.filenames[moduleId]
        layout.openPane(DefaultLayoutPaneID.Code)
        if (
          target?.type === 'Local' &&
          project &&
          project.executingPath !== target.value
        ) {
          kclManager.pendingFeatureTreeSourceSelection = {
            path: target.value,
            range: importedRange,
          }
          await navigate(getFileRoute(target.value))
          return
        }
        selectOperation(localRange)
      },
      [kclManager, layout, navigate, project, selectOperation]
    )
    const rowHost = useMemo<FeatureTreeRowHost>(
      () => ({ fileOperations: app.fileOperations, revealSource }),
      [app.fileOperations, revealSource]
    )

    const hasParseErrors = kclManager.hasParseErrors()
    const hasUnrenderedChanges = shouldDisableModelingForUnrenderedChanges({
      settings: settingsValues,
      hasEditsSinceLastExecution:
        kclManager.hasEditsSinceLastExecutionSignal.value,
    })
    const running = kclManager.isExecuting
    const operations = kclManager.operationsByModule
    const model = buildFeatureTreeModel({
      operations,
      failedOperations: kclManager.errors.map((error) => error.operations),
      lastSuccessfulOperations: kclManager.lastSuccessfulOperations,
      code: kclManager.codeSignal.value,
      lastSuccessfulCode: kclManager.lastSuccessfulCode,
      running,
      hasParseErrors,
      hasUnrenderedChanges,
    })
    const diagnostic = hasParseErrors
      ? kclManager.diagnosticsSignal.value.find(
          (diagnostic) => diagnostic.severity === 'error'
        )
      : undefined
    const quickFix = diagnostic?.actions?.[0]

    return (
      <FeatureTreeContents
        browser={browser}
        model={model}
        operations={operations}
        running={running}
        hasParseErrors={hasParseErrors}
        hasUnrenderedChanges={hasUnrenderedChanges}
        parseMessage={diagnostic?.message}
        showError={() => {
          layout.openPane(DefaultLayoutPaneID.Code)
          kclManager.scrollToFirstErrorDiagnosticIfExists()
        }}
        quickFix={
          diagnostic && quickFix
            ? {
                name: quickFix.name,
                run: () =>
                  quickFix.apply(
                    kclManager.editorView,
                    diagnostic.from,
                    diagnostic.to
                  ),
              }
            : undefined
        }
        renderModel={
          executionService ? () => executionService.executeCode() : undefined
        }
        renderHotkey={unrenderedExecuteHotkeyLabel}
        liveActiveModuleId={kclManager.liveActiveModuleId}
        liveLatestOperationKey={kclManager.liveLatestOperationKey}
        rowHost={rowHost}
        systemDeps={systemDeps}
        modelingActor={modelingActor}
        modelingState={modelingState}
        modelingSend={modelingSend}
        engineCommandManager={engineCommandManager}
        selectOperation={selectOperation}
        editorSelection={kclManager.editorState.selection}
      />
    )
  }
)

export interface FeatureTreeContentProps {
  browser?: boolean
  browserMenu?: ReactNode
  browserArtifactGraph?: SystemDeps['kclManager']['artifactGraph']
  model: ReturnType<typeof buildFeatureTreeModel>
  operations: OperationsByModule
  running: boolean
  hasParseErrors: boolean
  hasUnrenderedChanges: boolean
  disablePlanes?: boolean
  parseMessage?: string
  showError?: () => void
  quickFix?: { name: string; run: () => void }
  renderModel?: () => Promise<void>
  renderHotkey?: string
  liveActiveModuleId?: number | null
  liveLatestOperationKey: string | null
  rowHost: FeatureTreeRowHost
  systemDeps: SystemDeps
  modelingActor: ReturnType<typeof useModelingContext>['actor']
  modelingState: ReturnType<typeof useModelingContext>['state']
  modelingSend: ReturnType<typeof useModelingContext>['send']
  engineCommandManager: ConnectionManager
  selectOperation: (sourceRange: SourceRange) => void
  editorSelection: EditorSelection
}

export function FeatureTreeContents({
  browser,
  browserMenu,
  browserArtifactGraph,
  model,
  operations,
  running,
  hasParseErrors,
  hasUnrenderedChanges,
  disablePlanes = hasUnrenderedChanges,
  parseMessage,
  showError,
  quickFix,
  renderModel,
  renderHotkey,
  liveActiveModuleId,
  liveLatestOperationKey,
  rowHost,
  systemDeps,
  modelingActor,
  modelingState,
  modelingSend,
  engineCommandManager,
  selectOperation,
  editorSelection,
}: FeatureTreeContentProps) {
  const sketchNoFace = modelingState.matches('Sketch no face')
  const tree = useMemo(
    () => buildOperationTree(model.operations, ROOT_MODULE_ID),
    [model.operations]
  )
  const visibilityOperations = useMemo(
    () => getHideOperations(getAllOperations(operations)),
    [operations]
  )

  return (
    <div className={browser ? 'flex min-h-0 flex-col' : 'relative'}>
      <section
        data-testid="debug-panel"
        className={
          browser
            ? 'p-1 box-border'
            : 'absolute inset-0 p-1 box-border overflow-auto mr-1'
        }
      >
        <>
          {running && (
            <div className="text-xs bg-primary/10 text-primary py-2 px-2 rounded flex-none mb-2 border border-primary/20">
              Updating feature tree...
            </div>
          )}
          {!browser && !modelingState.matches('Sketch') && (
            <DefaultPlanes
              systemDeps={systemDeps}
              state={modelingState}
              send={modelingSend}
              openModeling={rowHost.openModeling}
              disabled={disablePlanes}
            />
          )}
          {hasUnrenderedChanges && !hasParseErrors && (
            <div className="text-sm bg-2 text-2 py-2 px-2 rounded flex flex-col gap-2 flex-none mb-2 border border-chalkboard-20 dark:border-chalkboard-80">
              <p className="font-medium">Feature tree actions are disabled.</p>
              <p className="text-xs opacity-80">
                {getUnrenderedChangesDisabledReason()}
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    renderModel?.().catch(reportRejection)
                  }}
                  disabled={running || !renderModel}
                  className="flex gap-1 items-center py-0 pl-0.5 pr-1 m-0 flex-none text-primary dark:text-primary border border-solid border-primary bg-primary/10 dark:bg-primary/20 hover:bg-primary/20 dark:hover:bg-primary/30 hover:border-primary active:border-primary disabled:cursor-wait disabled:opacity-70"
                >
                  <CustomIcon name="play" className="w-5 h-5" />
                  <span>Execute</span>
                  {renderHotkey && (
                    <kbd className="hotkey text-xs">{renderHotkey}</kbd>
                  )}
                </button>
              </div>
            </div>
          )}
          {hasParseErrors && (
            <div className="text-sm bg-destroy-80 text-chalkboard-10 py-2 px-2 rounded flex flex-col gap-2 flex-none mb-2">
              <p className="font-medium">
                KCL parse errors are blocking the current feature tree.
              </p>
              <p className="whitespace-pre-wrap break-words text-xs">
                {parseMessage ||
                  'Fix the parse error to rebuild the feature tree.'}
              </p>
              <p className="text-xs text-chalkboard-20">
                {hasParseErrors && tree.length > 0
                  ? 'Showing the last successful feature tree as a read-only reference. It may not match the current code.'
                  : 'No successful feature tree is available yet for this file.'}
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={showError}
                  disabled={!showError}
                  className="bg-chalkboard-10 text-destroy-80 p-1 rounded-sm flex-none hover:bg-chalkboard-10 hover:border-destroy-70 hover:text-destroy-80 border-transparent"
                >
                  View error
                </button>
                {quickFix && (
                  <button
                    onClick={quickFix.run}
                    className="bg-destroy-70 text-chalkboard-10 p-1 rounded-sm flex-none hover:bg-destroy-60 border-transparent"
                  >
                    {quickFix.name}
                  </button>
                )}
              </div>
            </div>
          )}
          {browser ? (
            <BrowserRows
              tree={tree}
              menu={browserMenu}
              operationProps={{
                rowHost,
                code: model.code,
                isStaleReference: model.readOnly,
                sketchNoFace,
                systemDeps,
                modelingActor,
                engineCommandManager,
                onSelect: selectOperation,
                visibilityOperations,
                editorSelection,
                liveActiveModuleId,
                liveLatestOperationKey,
              }}
              bodies={buildFeatureTreeBodies(
                browserArtifactGraph ?? systemDeps.kclManager.artifactGraph,
                indexHideOperations(operations)
              )}
              modelingState={modelingState}
              modelingSend={modelingSend}
              disablePlanes={disablePlanes}
            />
          ) : (
            <>
              {tree.map((node, index) => (
                <OperationTreeNodeItem
                  key={getOperationTreeNodeKey(node, index)}
                  node={node}
                  rowHost={rowHost}
                  code={model.code}
                  isStaleReference={model.readOnly}
                  sketchNoFace={sketchNoFace}
                  systemDeps={systemDeps}
                  modelingActor={modelingActor}
                  engineCommandManager={engineCommandManager}
                  onSelect={selectOperation}
                  visibilityOperations={visibilityOperations}
                  editorSelection={editorSelection}
                  liveActiveModuleId={liveActiveModuleId}
                  liveLatestOperationKey={liveLatestOperationKey}
                />
              ))}
            </>
          )}
        </>
      </section>
    </div>
  )
}

function BrowserRows({
  tree,
  menu,
  operationProps,
  bodies,
  modelingState,
  modelingSend,
  disablePlanes,
}: {
  tree: readonly OperationTreeNode[]
  menu?: ReactNode
  operationProps: Omit<OperationProps, 'item'>
  bodies: ReturnType<typeof buildFeatureTreeBodies>
  modelingState: FeatureTreeContentProps['modelingState']
  modelingSend: FeatureTreeContentProps['modelingSend']
  disablePlanes: boolean
}) {
  const features = 'scene-browser:features'
  const bodySection = 'scene-browser:bodies'
  const {
    systemDeps,
    rowHost,
    isStaleReference,
    liveActiveModuleId,
    editorSelection,
    code,
  } = operationProps
  const planes = modelingState.matches('Sketch')
    ? []
    : getDefaultPlaneRows(systemDeps.rustContext.defaultPlanes)
  const rows = browserOperationRows(tree, features, liveActiveModuleId)
  const operationLabel = (row: (typeof rows)[number]) =>
    row.kind === 'group'
      ? `${row.count} ${getOpTypeLabel(row.operationType)}s`
      : getOperationLabel(row.operation)
  const nodes = [
    { id: features, label: 'Feature Tree' },
    ...planes.map((plane) => ({
      id: `plane:${plane.key}`,
      parentId: features,
      label: plane.name,
      disabled: disablePlanes,
    })),
    ...rows.map((row) => ({
      id: row.id,
      parentId: row.parentId,
      label: operationLabel(row),
    })),
    { id: bodySection, label: 'Bodies' },
    ...bodies.map(({ id, label }) => ({
      id: `body:${id}`,
      parentId: bodySection,
      label,
      disabled: isStaleReference,
    })),
  ]
  const selected = modelingState.context.selectionRanges
  const bodyHost: BodiesHost = {
    kclManager: systemDeps.kclManager,
    modelingActor: operationProps.modelingActor,
    modelingContext: modelingState.context,
    modelingSend,
    readOnly: isStaleReference,
  }
  const selectedIds = [
    ...planes
      .filter((plane) =>
        selected.otherSelections.some(
          (selection) =>
            typeof selection === 'object' &&
            'id' in selection &&
            selection.id === plane.id
        )
      )
      .map((plane) => `plane:${plane.key}`),
    ...rows
      .filter(
        (row) =>
          row.kind === 'operation' &&
          !row.isModuleOwned &&
          (rowHost.isOperationSelected?.(row.operation) ??
            editorSelection.ranges.some(({ from, to }) =>
              isOverlap(
                sourceRangeToUtf16(row.operation.sourceRange, code),
                topLevelRange(from, to)
              )
            ))
      )
      .map(({ id }) => id),
    ...bodies
      .filter(({ id, artifact }) =>
        selected.graphSelections.some(
          (selection) =>
            (selection.engineEntityId ?? selection.artifact?.id) === id ||
            (!selection.engineEntityId &&
              !selection.artifact &&
              selection.codeRef?.range[2] === artifact.codeRef.range[2] &&
              isOverlap(selection.codeRef.range, artifact.codeRef.range))
        )
      )
      .map(({ id }) => `body:${id}`),
  ]
  return (
    <FeatureTree
      label="Scene browser"
      nodes={nodes}
      selectedIds={selectedIds}
      defaultExpandedIds={[
        features,
        bodySection,
        ...rows.filter(({ open }) => open).map(({ id }) => id),
      ]}
    >
      <FeatureTreeRow nodeId={features} label="Feature Tree" actions={menu} />
      {planes.length > 0 && (
        <DefaultPlanes
          systemDeps={systemDeps}
          state={modelingState}
          send={modelingSend}
          openModeling={rowHost.openModeling}
          disabled={disablePlanes}
          browser
        />
      )}
      {rows.map((row) =>
        row.kind === 'group' ? (
          <FeatureTreeRow
            key={row.id}
            nodeId={row.id}
            label={operationLabel(row)}
          />
        ) : (
          <OperationItem
            key={row.id}
            {...operationProps}
            item={row.operation}
            rowId={row.id}
            moduleBranchId={row.moduleBranchId}
            referenceModuleId={row.referenceModuleId}
            isModuleOwned={row.isModuleOwned}
          />
        )
      )}
      <FeatureTreeRow nodeId={bodySection} label="Bodies" />
      {bodies.map(({ id, ...body }) => (
        <BodyItem key={id} {...body} host={bodyHost} rowId={`body:${id}`} />
      ))}
    </FeatureTree>
  )
}

interface VisibilityToggleProps {
  visible: boolean
  onVisibilityChange: () => unknown
}

/**
 * A grouping of operation items into a disclosure (or dropdown)
 */
function OperationItemGroup({
  items,
  rowHost,
  code,
  isStaleReference,
  sketchNoFace,
  systemDeps,
  modelingActor,
  engineCommandManager,
  onSelect,
  visibilityOperations,
  editorSelection,
  isModuleOwned = false,
  liveLatestOperationKey,
}: Omit<OperationProps, 'item'> & {
  items: Operation[]
  isModuleOwned?: boolean
}) {
  const contentItems = items.filter((item) => item.type !== 'GroupEnd')
  if (contentItems.length === 0) {
    return null
  }

  const parentItem =
    contentItems[0]?.type === 'GroupBegin' &&
    items.some((i) => i.type === 'GroupEnd')
      ? contentItems[0]
      : undefined
  const childItems = parentItem
    ? contentItems.filter((i) => i !== parentItem)
    : []

  if (parentItem) {
    if (childItems.length === 0) {
      return (
        <OperationItem
          item={parentItem}
          rowHost={rowHost}
          code={code}
          isStaleReference={isStaleReference}
          sketchNoFace={sketchNoFace}
          systemDeps={systemDeps}
          modelingActor={modelingActor}
          engineCommandManager={engineCommandManager}
          onSelect={onSelect}
          visibilityOperations={visibilityOperations}
          editorSelection={editorSelection}
          isModuleOwned={isModuleOwned}
          liveLatestOperationKey={liveLatestOperationKey}
        />
      )
    }

    return (
      <Disclosure>
        <div className="flex items-start gap-1">
          <Disclosure.Button
            data-testid="operation-group-caret"
            className="reset !px-0 !py-1 self-stretch !border-transparent focus-within:bg-primary/25 hover:!bg-2 hover:focus-within:bg-primary/25"
          >
            <CustomIcon
              name="caretDown"
              className="w-4 h-4 block -rotate-90 ui-open:rotate-0 ui-open:transform"
              aria-hidden
            />
          </Disclosure.Button>
          <div className="flex-1 min-w-0">
            <OperationItem
              item={parentItem}
              rowHost={rowHost}
              code={code}
              isStaleReference={isStaleReference}
              sketchNoFace={sketchNoFace}
              systemDeps={systemDeps}
              modelingActor={modelingActor}
              engineCommandManager={engineCommandManager}
              onSelect={onSelect}
              visibilityOperations={visibilityOperations}
              editorSelection={editorSelection}
              isModuleOwned={isModuleOwned}
              liveLatestOperationKey={liveLatestOperationKey}
            />
          </div>
        </div>
        <Disclosure.Panel>
          <div className="border-l b-4 ml-6">
            {childItems.map((item, index) => {
              return (
                <OperationItem
                  key={getOperationTreeNodeKey(item, index)}
                  item={item}
                  rowHost={rowHost}
                  code={code}
                  isStaleReference={isStaleReference}
                  sketchNoFace={sketchNoFace}
                  systemDeps={systemDeps}
                  modelingActor={modelingActor}
                  engineCommandManager={engineCommandManager}
                  onSelect={onSelect}
                  visibilityOperations={visibilityOperations}
                  editorSelection={editorSelection}
                  size="sm"
                  isModuleOwned={isModuleOwned}
                  liveLatestOperationKey={liveLatestOperationKey}
                />
              )
            })}
          </div>
        </Disclosure.Panel>
      </Disclosure>
    )
  }

  return (
    <Disclosure>
      <Disclosure.Button className="reset w-full min-w-[0px] !px-1 flex items-center gap-2 text-left text-base !border-transparent focus-within:bg-primary/25 hover:!bg-2 hover:focus-within:bg-primary/25">
        <CustomIcon
          name="caretDown"
          className="w-6 h-6 block self-start -rotate-90 ui-open:rotate-0 ui-open:transform"
          aria-hidden
        />
        <span className="text-sm flex-1">
          {contentItems.length} {getOpTypeLabel(contentItems[0].type)}s
        </span>
      </Disclosure.Button>
      <Disclosure.Panel as="ul" className="border-b b-4">
        <div className="border-l b-4 ml-4">
          {contentItems.map((op, index) => {
            return (
              <OperationItem
                key={getOperationTreeNodeKey(op, index)}
                item={op}
                rowHost={rowHost}
                code={code}
                isStaleReference={isStaleReference}
                sketchNoFace={sketchNoFace}
                systemDeps={systemDeps}
                modelingActor={modelingActor}
                engineCommandManager={engineCommandManager}
                onSelect={onSelect}
                visibilityOperations={visibilityOperations}
                editorSelection={editorSelection}
                size="sm"
                isModuleOwned={isModuleOwned}
                liveLatestOperationKey={liveLatestOperationKey}
              />
            )
          })}
        </div>
      </Disclosure.Panel>
    </Disclosure>
  )
}

function OperationBranchGroup({
  parentItem,
  rowHost,
  childItems,
  code,
  isStaleReference,
  sketchNoFace,
  systemDeps,
  modelingActor,
  engineCommandManager,
  onSelect,
  visibilityOperations,
  editorSelection,
  isModuleOwned = false,
  liveActiveModuleId,
  liveLatestOperationKey,
}: Omit<OperationProps, 'item'> & {
  parentItem: ModuleInstanceOperation
  childItems: OperationTreeNode[]
  isModuleOwned?: boolean
}) {
  if (childItems.length === 0) {
    return (
      <OperationItem
        item={parentItem}
        rowHost={rowHost}
        code={code}
        isStaleReference={isStaleReference}
        sketchNoFace={sketchNoFace}
        systemDeps={systemDeps}
        modelingActor={modelingActor}
        engineCommandManager={engineCommandManager}
        onSelect={onSelect}
        visibilityOperations={visibilityOperations}
        editorSelection={editorSelection}
        isModuleOwned={true}
        liveLatestOperationKey={liveLatestOperationKey}
      />
    )
  }

  // During live execution, only expand the branch whose module received the
  // latest operation.  Outside live execution every branch defaults open.
  // Changing the key forces a Disclosure remount with the new defaultOpen
  // (headlessui v1 does not support a controlled `open` prop).
  const isLive = liveActiveModuleId != null
  const shouldBeOpen = !isLive || liveActiveModuleId === parentItem.moduleId

  return (
    <Disclosure
      key={`${parentItem.moduleId}-${shouldBeOpen}`}
      defaultOpen={shouldBeOpen}
    >
      <div
        className="flex items-start gap-1"
        data-module-branch={parentItem.moduleId}
      >
        <Disclosure.Button
          data-testid="operation-group-caret"
          className="reset !px-0 !py-1 self-stretch !border-transparent focus-within:bg-primary/25 hover:!bg-2 hover:focus-within:bg-primary/25"
        >
          <CustomIcon
            name="caretDown"
            className="w-4 h-4 block -rotate-90 ui-open:rotate-0 ui-open:transform"
            aria-hidden
          />
        </Disclosure.Button>
        <div className="flex-1 min-w-0">
          <OperationItem
            item={parentItem}
            rowHost={rowHost}
            code={code}
            isStaleReference={isStaleReference}
            sketchNoFace={sketchNoFace}
            systemDeps={systemDeps}
            modelingActor={modelingActor}
            engineCommandManager={engineCommandManager}
            onSelect={onSelect}
            visibilityOperations={visibilityOperations}
            editorSelection={editorSelection}
            isModuleOwned={true}
            liveLatestOperationKey={liveLatestOperationKey}
          />
        </div>
      </div>
      <Disclosure.Panel>
        <div className="border-l b-4 ml-6">
          {childItems.map((node, index) => {
            return (
              <OperationTreeNodeItem
                key={getOperationTreeNodeKey(node, index)}
                node={node}
                rowHost={rowHost}
                code={code}
                isStaleReference={isStaleReference}
                sketchNoFace={sketchNoFace}
                systemDeps={systemDeps}
                modelingActor={modelingActor}
                engineCommandManager={engineCommandManager}
                onSelect={onSelect}
                visibilityOperations={visibilityOperations}
                editorSelection={editorSelection}
                isModuleOwned={true}
                liveLatestOperationKey={liveLatestOperationKey}
              />
            )
          })}
        </div>
      </Disclosure.Panel>
    </Disclosure>
  )
}

const OperationTreeNodeItem = memo(function OperationTreeNodeItem({
  node,
  ...props
}: Omit<OperationProps, 'item'> & {
  node: OperationTreeNode
  isModuleOwned?: boolean
}) {
  if (isArray(node)) {
    return <OperationItemGroup items={node} {...props} />
  }

  if (isOperationTreeBranch(node)) {
    return (
      <OperationBranchGroup
        parentItem={node.parent}
        childItems={node.children}
        {...props}
      />
    )
  }

  // A plain ModuleInstance node (not a branch) is a deduplicated reference.
  // Clicking it should scroll to the expanded branch for that module.
  const referenceModuleId =
    node.type === 'ModuleInstance' ? node.moduleId : undefined

  return (
    <OperationItem
      item={node}
      {...props}
      referenceModuleId={referenceModuleId}
    />
  )
})

type OpValueProps = {
  name: string
  type?: Operation['type']
  variableName?: string
  valueDetail?: {
    calculated: OpKclValue
    display: string
  }
  /** A named view is described by the name it declares, not by its variable. */
  isNamedView?: boolean
}

/**
 * More generic version of OperationListItem,
 * to be used for default planes after we fix them and
 * add them to the artifact graph / feature tree
 */
export const OperationItemWrapper = memo(
  ({
    icon,
    rowId,
    moduleBranchId,
    name,
    type,
    variableName,
    visibilityToggle,
    valueDetail,
    isNamedView,
    menuItems,
    errors,
    customSuffix,
    className,
    Tooltip,
    size = 'default',
    onClick,
    onDoubleClick,
    onContextMenu,
    ...props
  }: Omit<
    React.ButtonHTMLAttributes<HTMLButtonElement>,
    'type' | 'onClick' | 'onDoubleClick' | 'onContextMenu'
  > & {
    icon: CustomIconName
    rowId?: string
    moduleBranchId?: number
    visibilityToggle?: VisibilityToggleProps
    customSuffix?: React.JSX.Element
    menuItems?: ComponentProps<typeof ContextMenu>['items']
    errors?: Diagnostic[]
    onContextMenu?: ComponentProps<
      typeof RowItemWithIconMenuAndToggle
    >['onContextMenu']
    onClick?: (event: Pick<Event, 'target'>) => void
    onDoubleClick?: () => void
    Tooltip?: ReactNode
    isSelected?: boolean
    size?: 'default' | 'sm'
  } & OpValueProps) => {
    if (rowId)
      return (
        <FeatureTreeRow
          nodeId={rowId}
          moduleId={moduleBranchId}
          label={variableName && valueDetail ? name : (variableName ?? name)}
          icon={<CustomIcon name={icon} className="w-5 h-5" />}
          tooltip={Tooltip}
          detail={
            valueDetail
              ? getOperationCalculatedDisplay(valueDetail.calculated)
              : customSuffix
          }
          status={errors?.length ? 'has error' : undefined}
          disabled={props.disabled}
          visibility={visibilityToggle}
          menuItems={menuItems}
          onSelect={onClick}
          onDoubleClick={onDoubleClick}
          onContextMenu={onContextMenu}
        />
      )
    return (
      <RowItemWithIconMenuAndToggle
        {...props}
        onClick={onClick}
        onDoubleClick={onDoubleClick}
        onContextMenu={onContextMenu}
        icon={icon}
        size={size}
        LabelSecondary={
          <>
            {valueDetail ? (
              <>
                {variableName ? (
                  <span className="text-sm">{variableName}</span>
                ) : null}
                <code
                  data-testid="value-detail"
                  className="block min-w-[0px] flex-auto overflow-hidden whitespace-nowrap overflow-ellipsis text-chalkboard-70 dark:text-chalkboard-40 text-xs"
                >
                  {getOperationCalculatedDisplay(valueDetail.calculated)}
                </code>
              </>
            ) : null}
            {customSuffix ?? null}
          </>
        }
        Warning={
          errors && errors.length > 0 ? (
            <em className="text-destroy-80 text-xs">has error</em>
          ) : null
        }
        Tooltip={Tooltip}
        Toggle={
          visibilityToggle ? <VisibilityToggle {...visibilityToggle} /> : null
        }
        menuItems={menuItems}
      >
        {variableName && valueDetail ? name : (variableName ?? name)}
      </RowItemWithIconMenuAndToggle>
    )
  }
)

export function namedViewTooltipText({
  name,
  valueDetail,
  variableName,
}: {
  name: string
  valueDetail: {
    calculated: OpKclValue
    display: string
  }
  variableName?: string
}): string {
  const viewName = getOperationCalculatedDisplay(valueDetail.calculated)
  const declaration = variableName ? `, declared as ${variableName}` : ''

  return `${name} "${viewName}"${declaration}`
}

export function VariableTooltipContents({
  variableName,
  valueDetail,
  name,
  type,
  isNamedView,
}: OpValueProps) {
  if (isNamedView && valueDetail) {
    return <>{namedViewTooltipText({ name, valueDetail, variableName })}</>
  }

  return variableName && valueDetail ? (
    <div className="flex flex-col gap-2">
      <p>
        <span>{name}</span>
        <span> named </span>
        <span>{variableName ?? ''}</span>
      </p>
      <p className="font-mono text-xs">
        <span>{getOperationCalculatedDisplay(valueDetail.calculated)}</span>
        <span> = </span>
        <span>{valueDetail.display}</span>
      </p>
    </div>
  ) : type === 'GroupBegin' ? (
    <>{`Function call of ${name} named ${variableName}`}</>
  ) : (
    <>{`${variableName ? '' : 'Unnamed '}${name}${variableName ? ` named ${variableName}` : ''}`}</>
  )
}

interface OperationProps {
  item: Operation
  rowHost: FeatureTreeRowHost
  rowId?: string
  moduleBranchId?: number
  code: string
  isStaleReference?: boolean
  sketchNoFace: boolean
  systemDeps: SystemDeps
  engineCommandManager: ConnectionManager
  modelingActor: ReturnType<typeof useModelingContext>['actor']
  onSelect: (sourceRange: SourceRange) => void
  visibilityOperations: Operation[]
  editorSelection: EditorSelection
  size?: 'default' | 'sm'
  isModuleOwned?: boolean
  /** During live execution, the module that received the latest operation. */
  liveActiveModuleId?: number | null
  /** During live execution, the operation that was most recently added. */
  liveLatestOperationKey: string | null
  /** When set, this item is a deduplicated module reference; clicking scrolls to the expanded branch. */
  referenceModuleId?: number
}

export function getFeatureTreeSketchSelectionContext({
  modelingActor,
}: Pick<OperationProps, 'modelingActor'>) {
  const modelingSnapshot = modelingActor.getSnapshot()
  return {
    sketchNoFace: modelingSnapshot.matches('Sketch no face'),
  }
}

function getFeatureTreeArtifactForEditOperation(
  operation: Operation,
  artifactGraph: SystemDeps['kclManager']['artifactGraph']
) {
  if (
    'sourceRange' in operation &&
    operation.sourceRange != null &&
    isArray(operation.sourceRange) &&
    operation.sourceRange.length >= 2
  ) {
    const sourceRange = operation.sourceRange
    const artifact = getArtifactFromRange(
      [sourceRange[0], sourceRange[1], sourceRange[2] ?? 0],
      artifactGraph
    )
    if (artifact) return artifact
  }

  if (operation.type === 'StdLibCall') {
    return findOperationArtifact(operation, artifactGraph) ?? undefined
  }

  return undefined
}

async function applyZ0006FixAndReselectFeatureTreeOperation({
  operation,
  systemDeps,
}: {
  operation: StdLibCallOperation
  systemDeps: SystemDeps
}): Promise<StdLibCallOperation | undefined> {
  const beforeOperations = getAllOperations(
    systemDeps.kclManager.lastSuccessfulOperations
  )
  const applied = await systemDeps.kclManager.applyZ0006FixBeforeEdit()
  if (!applied) return operation

  return findSameVisibleStdLibOperationAfterSourceChange({
    operation,
    beforeOperations,
    afterOperations: getAllOperations(
      systemDeps.kclManager.lastSuccessfulOperations
    ),
  })
}

async function prepareFeatureTreeEditCommand({
  operation,
  artifact,
  commandBarActor,
  selectOperation,
  systemDeps,
}: {
  operation: Operation
  artifact: ReturnType<typeof getArtifactFromRange> | undefined
  commandBarActor: CommandBarActorType
  selectOperation: () => Promise<void>
  systemDeps: SystemDeps
}) {
  await selectOperation()

  let operationToEdit: Operation | undefined = operation
  if (
    operation.type === 'StdLibCall' &&
    supportsZ0006AutoFixBeforeFeatureTreeEdit(operation)
  ) {
    operationToEdit = await applyZ0006FixAndReselectFeatureTreeOperation({
      operation,
      systemDeps,
    })
  }

  if (!operationToEdit) {
    toast.error(
      'Could not safely reselect operation after automatic migration. Please try again.'
    )
    return
  }

  const artifactForEdit:
    | NonNullable<ReturnType<typeof getArtifactFromRange>>
    | undefined =
    operationToEdit === operation
      ? (artifact ?? undefined)
      : getFeatureTreeArtifactForEditOperation(
          operationToEdit,
          systemDeps.kclManager.artifactGraph
        )

  return prepareEditCommand({
    artifactGraph: systemDeps.kclManager.artifactGraph,
    code: systemDeps.kclManager.code,
    commandBarActor,
    operation: operationToEdit,
    rustContext: systemDeps.rustContext,
    artifact: artifactForEdit,
  })
}

/**
 * A button with an icon, name, and context menu
 * for an operation in the feature tree.
 */
export const OperationItem = ({
  item,
  rowHost,
  rowId,
  moduleBranchId,
  code,
  isStaleReference = false,
  sketchNoFace,
  onSelect,
  systemDeps,
  modelingActor,
  engineCommandManager,
  size,
  isModuleOwned = false,
  referenceModuleId,
  visibilityOperations,
  editorSelection,
  liveLatestOperationKey,
}: OperationProps) => {
  useSignals()
  const { kclManager, commandBarActor } = systemDeps
  const { fileOperations, revealSource } = rowHost
  const diagnostics = kclManager.diagnosticsSignal.value
  const liveAst = kclManager.astSignal.value
  const ast = kclManager.hasParseErrors() ? kclManager.lastGoodAst : liveAst
  const wasmInstance = use(kclManager.wasmInstancePromise)
  const name = getOperationLabel(item)
  // Imported rows cannot select text in the active file.
  const sourceRange =
    !isModuleOwned &&
    'sourceRange' in item &&
    sourceRangeToUtf16(sourceRangeFromRust(item.sourceRange), kclManager.code)
  const isLiveLatest = liveLatestOperationKey === getOperationKey(item)
  const isEditorSelected = useMemo(() => {
    if (!sourceRange) {
      return false
    }

    return editorSelection.ranges.some(({ from, to }) => {
      return isOverlap(sourceRange, topLevelRange(from, to))
    })
  }, [editorSelection, sourceRange])
  const isSelected =
    isLiveLatest || (rowHost.isOperationSelected?.(item) ?? isEditorSelected)
  const valueDetail = useMemo(() => {
    return getFeatureTreeValueDetail(item, code)
  }, [item, code])

  const isNamedView = item.type === 'StdLibCall' && item.name === 'view::named'

  const variableName = useMemo(() => {
    // Module-owned ModuleInstance operations have a nodePath relative to their
    // own module's AST, not the currently open file.  Looking up the import
    // alias in the wrong AST would return a bogus result (e.g. the parent
    // module's alias).  Other operation types (VariableDeclaration, etc.)
    // derive their name from the operation data directly, so they're safe.
    if (isModuleOwned && item.type === 'ModuleInstance') return undefined
    return getOperationVariableName(item, ast, wasmInstance)
  }, [item, ast, wasmInstance, isModuleOwned])

  const errors = useMemo(() => {
    if (isStaleReference || isModuleOwned) {
      return []
    }
    return diagnostics.filter(
      (diag) =>
        diag.severity === 'error' &&
        'sourceRange' in item &&
        diag.from >= toUtf16(item.sourceRange[0], code) &&
        diag.to <= toUtf16(item.sourceRange[1], code)
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps -- TODO: blanket-ignored fix me!
  }, [diagnostics.length, isModuleOwned, isStaleReference])

  const selectOperation = useCallback(
    async (providedSourceRange?: SourceRange) => {
      if (isModuleOwned) {
        return
      }
      const sketchSelectionContext = getFeatureTreeSketchSelectionContext({
        modelingActor,
      })
      if (sketchSelectionContext.sketchNoFace) {
        if (isOffsetPlane(item)) {
          const artifact = findOperationPlaneArtifact(
            item,
            kclManager.artifactGraph
          )
          void selectSketchPlane(artifact?.id, kclManager)
        }
      } else if (providedSourceRange !== undefined) {
        onSelect(sourceRangeFromRust(providedSourceRange))
      } else {
        if (item.type === 'GroupEnd') {
          return
        }
        onSelect(sourceRangeFromRust(item.sourceRange))
      }
    },
    [isModuleOwned, modelingActor, onSelect, item, kclManager]
  )

  const viewOperationSource = useCallback(
    async (providedSourceRange?: SourceRange) => {
      if (item.type === 'GroupEnd') {
        return
      }

      const targetModuleId =
        item.type === 'ModuleInstance'
          ? item.moduleId
          : (providedSourceRange?.[2] ?? item.sourceRange[2])
      const moduleStartRange: SourceRange = [0, 0, targetModuleId]
      await revealSource({
        moduleId: targetModuleId,
        localRange:
          providedSourceRange ??
          (item.type === 'ModuleInstance'
            ? moduleStartRange
            : item.sourceRange),
        importedRange: providedSourceRange ?? item.sourceRange,
      })
    },
    [item, revealSource]
  )

  const enterEditFlow = useCallback(() => {
    if (isModuleOwned) {
      return
    }
    if (
      item.type === 'StdLibCall' ||
      item.type === 'VariableDeclaration' ||
      (item.type === 'GroupBegin' && item.group.type === 'SketchBlock')
    ) {
      const artifact =
        getArtifactFromRange(
          item.sourceRange,
          systemDeps.kclManager.artifactGraph
        ) ?? undefined
      if (
        item.type === 'GroupBegin' &&
        item.group.type === 'SketchBlock' &&
        artifact?.type === 'sketchBlock' &&
        artifact.id &&
        typeof artifact.sketchId === 'number'
      ) {
        // Allow double clicking on any sketch even with shift pressed
        rowHost.openModeling?.()
        modelingActor.send({
          type: 'Edit sketch solve',
          data: { artifactId: artifact.id },
        })
        return
      }

      prepareFeatureTreeEditCommand({
        operation: item,
        artifact,
        commandBarActor,
        selectOperation,
        systemDeps,
      }).catch((e) => {
        const message = err(e) ? e.message : JSON.stringify(e)
        toast.error(message, {
          duration:
            message === LEGACY_SKETCH_MODE_REMOVED_MESSAGE ? 5000 : undefined,
        })
      })
    }
  }, [
    isModuleOwned,
    item,
    modelingActor,
    commandBarActor,
    selectOperation,
    systemDeps,
    rowHost,
  ])

  function enterAppearanceFlow() {
    if (isModuleOwned) return
    selectOperation()
      .then(() => {
        if (
          item.type === 'StdLibCall' ||
          (item.type === 'GroupBegin' && item.group.type === 'FunctionCall')
        ) {
          selectCommand(commandBarActor, {
            name: 'Appearance',
            groupId: 'modeling',
          })
        }
      })
      .catch((e) => toast.error(e))
  }

  function enterTranslateFlow() {
    if (isModuleOwned) return
    selectOperation()
      .then(() => {
        if (item.type === 'StdLibCall' || item.type === 'GroupBegin') {
          selectCommand(commandBarActor, {
            name: 'Translate',
            groupId: 'modeling',
          })
        }
      })
      .catch((e) => toast.error(e))
  }

  function enterRotateFlow() {
    if (isModuleOwned) return
    selectOperation()
      .then(() => {
        if (item.type === 'StdLibCall' || item.type === 'GroupBegin') {
          selectCommand(commandBarActor, {
            name: 'Rotate',
            groupId: 'modeling',
          })
        }
      })
      .catch((e) => toast.error(e))
  }

  function enterScaleFlow() {
    if (isModuleOwned) return
    selectOperation()
      .then(() => {
        if (item.type === 'StdLibCall' || item.type === 'GroupBegin') {
          selectCommand(commandBarActor, {
            name: 'Scale',
            groupId: 'modeling',
          })
        }
      })
      .catch((e) => toast.error(e))
  }

  function enterCloneFlow() {
    if (isModuleOwned) return
    selectOperation()
      .then(() => {
        if (item.type === 'StdLibCall' || item.type === 'GroupBegin') {
          selectCommand(commandBarActor, {
            name: 'Clone',
            groupId: 'modeling',
          })
        }
      })
      .catch((e) => toast.error(e))
  }

  function deleteOperation() {
    if (isModuleOwned) {
      return
    }
    if (
      item.type === 'StdLibCall' ||
      item.type === 'GroupBegin' ||
      item.type === 'VariableDeclaration'
    ) {
      const maybeArtifact =
        getArtifactFromRange(item.sourceRange, kclManager.artifactGraph) ??
        undefined
      sendDeleteCommand({
        artifact: maybeArtifact,
        targetSourceRange: item.sourceRange,
        systemDeps,
      }).catch((e) => {
        toast.error(isErr(e) ? e.message : JSON.stringify(e))
      })
    }
  }

  function startSketchOnOffsetPlane() {
    if (isModuleOwned) {
      return
    }
    if (isOffsetPlane(item)) {
      const artifact = findOperationPlaneArtifact(
        item,
        kclManager.artifactGraph
      )
      if (artifact?.id) {
        rowHost.openModeling?.()
        kclManager.sceneInfra.modelingSend({
          type: 'Enter sketch',
          data: { forceNewSketch: true },
        })

        void selectSketchPlane(artifact.id, kclManager)
      }
    }
  }

  function canExportDxf(
    item: Operation
  ): item is Parameters<typeof exportSketchToDxf>[0] {
    return (
      (item.type === 'StdLibCall' &&
        (item.name === 'startSketchOn' || item.name === 'subtract2d')) ||
      (item.type === 'GroupBegin' && item.group.type === 'SketchBlock')
    )
  }

  function exportDxf() {
    if (!canExportDxf(item)) {
      return
    }
    exportSketchToDxf(item, {
      fileOperations,
      engineCommandManager,
      kclManager,
      toast,
      uuidv4,
      base64Decode,
      browserSaveFile,
    }).catch(reportRejection)
  }

  const menuItems = useMemo(
    () => {
      const viewSourceMenuItem = (
        <ContextMenuItem
          onClick={() => {
            if (item.type === 'GroupEnd') {
              return
            }
            void viewOperationSource().catch(reportRejection)
          }}
        >
          View KCL source code
        </ContextMenuItem>
      )

      if (isStaleReference) {
        return []
      }

      if (isModuleOwned) {
        return [viewSourceMenuItem]
      }

      return [
        viewSourceMenuItem,
        ...(item.type === 'GroupBegin' && item.group.type === 'FunctionCall'
          ? [
              <ContextMenuItem
                onClick={() => {
                  if (item.type !== 'GroupBegin') {
                    return
                  }
                  if (item.group.type !== 'FunctionCall') {
                    // TODO: Add module instance support.
                    return
                  }
                  const functionRange = item.group.functionSourceRange
                  // For some reason, the cursor goes to the end of the source
                  // range we select.  So set the end equal to the beginning.
                  functionRange[1] = functionRange[0]
                  viewOperationSource(functionRange).catch(reportRejection)
                }}
              >
                View function definition
              </ContextMenuItem>,
            ]
          : []),
        ...(isOffsetPlane(item)
          ? [
              <ContextMenuItem onClick={startSketchOnOffsetPlane}>
                Start Sketch
              </ContextMenuItem>,
            ]
          : []),
        ...(canExportDxf(item)
          ? [
              <ContextMenuItem
                onClick={exportDxf}
                data-testid="context-menu-export-dxf"
              >
                Export to DXF
              </ContextMenuItem>,
            ]
          : []),
        ...(item.type === 'StdLibCall' ||
        item.type === 'VariableDeclaration' ||
        (item.type === 'GroupBegin' && item.group.type === 'SketchBlock')
          ? [
              <ContextMenuItem
                disabled={
                  item.type !== 'VariableDeclaration' &&
                  item.type === 'StdLibCall' &&
                  stdLibMap[item.name]?.prepareToEdit === undefined
                }
                onClick={enterEditFlow}
                hotkey="Double click"
              >
                Edit
              </ContextMenuItem>,
            ]
          : []),
        ...(item.type === 'StdLibCall' ||
        (item.type === 'GroupBegin' && item.group.type === 'FunctionCall')
          ? [
              <ContextMenuItem
                disabled={
                  !(
                    (item.type === 'GroupBegin' &&
                      item.group.type === 'FunctionCall') ||
                    (item.type === 'StdLibCall' &&
                      stdLibMap[item.name]?.supportsAppearance)
                  )
                }
                onClick={enterAppearanceFlow}
                data-testid="context-menu-set-appearance"
              >
                Set appearance
              </ContextMenuItem>,
            ]
          : []),
        ...(item.type === 'StdLibCall' || item.type === 'GroupBegin'
          ? [
              <ContextMenuItem
                onClick={enterTranslateFlow}
                data-testid="context-menu-set-translate"
                disabled={
                  item.type !== 'GroupBegin' &&
                  !stdLibMap[item.name]?.supportsTransform &&
                  !stdLibMap[item.name]?.supportsTranslate
                }
              >
                Translate
              </ContextMenuItem>,
              <ContextMenuItem
                onClick={enterRotateFlow}
                data-testid="context-menu-set-rotate"
                disabled={
                  item.type !== 'GroupBegin' &&
                  !stdLibMap[item.name]?.supportsTransform &&
                  !stdLibMap[item.name]?.supportsRotate
                }
              >
                Rotate
              </ContextMenuItem>,
              <ContextMenuItem
                onClick={enterScaleFlow}
                data-testid="context-menu-set-scale"
                disabled={
                  item.type !== 'GroupBegin' &&
                  !stdLibMap[item.name]?.supportsTransform &&
                  !stdLibMap[item.name]?.supportsScale
                }
              >
                Scale
              </ContextMenuItem>,
              <ContextMenuItem
                onClick={enterCloneFlow}
                data-testid="context-menu-clone"
                disabled={
                  item.type !== 'GroupBegin' &&
                  !stdLibMap[item.name]?.supportsTransform
                }
              >
                Clone
              </ContextMenuItem>,
            ]
          : []),
        ...(item.type === 'StdLibCall' ||
        item.type === 'GroupBegin' ||
        item.type === 'VariableDeclaration'
          ? [
              <ContextMenuItem
                onClick={deleteOperation}
                hotkey="Delete"
                data-testid="context-menu-delete"
              >
                Remove operation
              </ContextMenuItem>,
            ]
          : []),
      ]
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- TODO: blanket-ignored fix me!
    [item, isModuleOwned, isStaleReference, viewOperationSource]
  )

  const enabled = (!sketchNoFace || isOffsetPlane(item)) && !isStaleReference

  // Imported rows never show an active-file visibility toggle.
  const visibilityState: FeatureTreeVisibilityState = isModuleOwned
    ? { canToggleVisibility: false }
    : resolveFeatureTreeVisibility({
        item,
        operations: visibilityOperations,
        artifactGraph: kclManager.artifactGraph,
      })

  return (
    <OperationItemWrapper
      rowId={rowId}
      moduleBranchId={moduleBranchId}
      icon={getOperationIcon(item)}
      name={name}
      type={item.type}
      variableName={variableName}
      valueDetail={valueDetail}
      isNamedView={isNamedView}
      customSuffix={
        item.type === 'ModuleInstance' && item.glob ? (
          <span className="text-chalkboard-60 dark:text-chalkboard-50 text-xs">
            *
          </span>
        ) : undefined
      }
      Tooltip={
        isModuleOwned ? undefined : (
          <Tooltip
            position="bottom-left"
            wrapperClassName="left-0 right-0"
            contentClassName="text-sm max-w-full"
          >
            <VariableTooltipContents
              variableName={variableName}
              valueDetail={valueDetail}
              name={name}
              type={item.type}
              isNamedView={isNamedView}
            />
          </Tooltip>
        )
      }
      menuItems={menuItems}
      onClick={
        referenceModuleId != null
          ? (e) => {
              const container = (e.target as HTMLElement).closest(
                '[data-testid="debug-panel"]'
              )
              const branch = container?.querySelector(
                `[data-module-branch="${referenceModuleId}"]`
              ) as HTMLElement | null
              if (branch) {
                branch.scrollIntoView({ block: 'center', behavior: 'instant' })
                // Brief highlight on the module heading row.
                const rowSelector =
                  '[data-testid="feature-tree-operation-item"]'
                const row = branch.matches(rowSelector)
                  ? branch
                  : branch.querySelector<HTMLElement>(rowSelector)
                if (row) {
                  row.classList.add('bg-primary/25')
                  setTimeout(() => {
                    row.classList.remove('bg-primary/25')
                  }, 1500)
                }
              }
            }
          : isStaleReference || isModuleOwned
            ? undefined
            : () => {
                void selectOperation()
              }
      }
      onContextMenu={
        isStaleReference || isModuleOwned
          ? undefined
          : () => {
              void selectOperation()
            }
      }
      onDoubleClick={
        sketchNoFace || isStaleReference || isModuleOwned
          ? undefined
          : enterEditFlow
      } // no double click in "Sketch no face" mode
      isSelected={isSelected}
      errors={errors}
      disabled={!enabled && referenceModuleId == null}
      size={size}
      visibilityToggle={
        !isStaleReference &&
        !isModuleOwned &&
        visibilityState.canToggleVisibility
          ? {
              visible: visibilityState.hideOperation === undefined,
              onVisibilityChange: () => {
                selectOperation()
                  .then(() => {
                    if (visibilityState.hideOperation === undefined) {
                      onHide({
                        ast: kclManager.ast,
                        artifactGraph: kclManager.artifactGraph,
                        modelingActor,
                      })
                    } else if (visibilityState.targetArtifact !== undefined) {
                      onUnhide({
                        hideOperation: visibilityState.hideOperation,
                        targetArtifact: visibilityState.targetArtifact,
                        kclManager,
                      })
                        .then((result) => {
                          if (err(result)) {
                            toast.error(
                              result.message || 'Error while unhiding.'
                            )
                          }
                        })
                        .catch((e) => {
                          toast.error(e.message || 'Error while unhiding.')
                        })
                    }
                  })
                  .catch(reportRejection)
              },
            }
          : undefined
      }
    />
  )
}

function getDefaultPlaneRows(defaultPlanes: RustContext['defaultPlanes']) {
  if (!defaultPlanes) return []

  return [
    {
      name: 'Front plane',
      id: defaultPlanes.xz,
      key: 'xz',
      customSuffix: (
        <div className="text-blue-500/50 font-bold text-xs">XZ</div>
      ),
    },
    {
      name: 'Top plane',
      id: defaultPlanes.xy,
      key: 'xy',
      customSuffix: <div className="text-red-500/50 font-bold text-xs">XY</div>,
    },
    {
      name: 'Side plane',
      id: defaultPlanes.yz,
      key: 'yz',
      customSuffix: (
        <div className="text-green-500/50 font-bold text-xs">YZ</div>
      ),
    },
  ] as const
}

const DefaultPlanes = ({
  systemDeps,
  state: modelingState,
  send,
  openModeling,
  browser = false,
  disabled = false,
}: {
  systemDeps: SystemDeps
  state: FeatureTreeContentProps['modelingState']
  send: FeatureTreeContentProps['modelingSend']
  openModeling?: () => void
  browser?: boolean
  disabled?: boolean
}) => {
  const { rustContext, sceneInfra, kclManager } = systemDeps
  const sketchNoFace = modelingState.matches('Sketch no face')
  const selectedDefaultPlaneId =
    modelingState.context.selectionRanges.otherSelections.find(
      (selection) =>
        typeof selection === 'object' &&
        'id' in selection &&
        'name' in selection
    )?.id

  const onClickPlane = useCallback(
    (planeId: string) => {
      if (sketchNoFace) {
        void selectSketchPlane(planeId, kclManager)
      } else {
        const foundDefaultPlane =
          rustContext.defaultPlanes !== null &&
          Object.entries(rustContext.defaultPlanes).find(
            ([, plane]) => plane === planeId
          )
        if (foundDefaultPlane) {
          send({
            type: 'Set selection',
            data: {
              selectionType: 'defaultPlaneSelection',
              selection: {
                name: defaultPlaneNameToKcl(foundDefaultPlane[0] as PlaneName),
                id: planeId,
              },
            },
          })
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- TODO: blanket-ignored fix me!
    [sketchNoFace]
  )

  const startSketchOnDefaultPlane = useCallback(
    (planeId: string) => {
      openModeling?.()
      sceneInfra.modelingSend({
        type: 'Enter sketch',
        data: { forceNewSketch: true },
      })

      void selectSketchPlane(planeId, kclManager)
    },
    [sceneInfra, kclManager, openModeling]
  )

  const planes = getDefaultPlaneRows(rustContext.defaultPlanes)
  if (!planes.length) return null

  const Container = browser ? ReactFragment : 'div'

  return (
    <Container {...(browser ? {} : { className: 'mb-2' })}>
      {planes.map((plane) => (
        <OperationItemWrapper
          key={plane.key}
          rowId={browser ? `plane:${plane.key}` : undefined}
          customSuffix={plane.customSuffix}
          icon={'plane'}
          name={plane.name}
          disabled={disabled}
          isSelected={selectedDefaultPlaneId === plane.id}
          onClick={disabled ? undefined : () => onClickPlane(plane.id)}
          menuItems={
            disabled
              ? undefined
              : [
                  <ContextMenuItem
                    onClick={() => startSketchOnDefaultPlane(plane.id)}
                  >
                    Start Sketch
                  </ContextMenuItem>,
                ]
          }
          visibilityToggle={
            disabled
              ? undefined
              : {
                  visible:
                    modelingState.context.defaultPlaneVisibility[plane.key],
                  onVisibilityChange: () => {
                    send({
                      type: 'Toggle default plane visibility',
                      planeId: plane.id,
                      planeKey: plane.key,
                    })
                  },
                }
          }
        />
      ))}
      {!browser && <div className="h-px bg-chalkboard-50/20 my-2" />}
    </Container>
  )
}

/**
 * Helper function to get value detail for operations (variable declarations,
 * datums, and named views)
 * @param operation - The operation to extract value detail from
 * @param code - The source code string to extract values from
 * @returns Value detail object with display string and calculated value, or undefined if no value
 */
export function getFeatureTreeValueDetail(
  operation: Operation,
  code: string
):
  | {
      calculated: OpKclValue
      display: string
    }
  | undefined {
  if (operation.type === 'VariableDeclaration') {
    return {
      display: code.slice(
        ...operation.sourceRange.map((r) => toUtf16(r, code))
      ),
      calculated: operation.value,
    }
  }

  // Show datum name for GDT Datum operations
  if (operation.type === 'StdLibCall' && operation.name === 'gdt::datum') {
    const nameArg = operation.labeledArgs?.name
    if (nameArg?.sourceRange) {
      const nameRaw = code.slice(
        ...nameArg.sourceRange.map((r) => toUtf16(r, code))
      )
      const datumName = stripQuotes(nameRaw)
      if (datumName) {
        const stringValue: OpKclValue = {
          type: 'String',
          value: datumName,
        }
        return {
          display: datumName,
          calculated: stringValue,
        }
      }
    }
  }

  // Show the view name from the unlabeled first argument
  if (operation.type === 'StdLibCall' && operation.name === 'view::named') {
    const nameArg = operation.unlabeledArg
    if (nameArg?.value.type === 'String') {
      return {
        display: code.slice(
          ...nameArg.sourceRange.map((r) => toUtf16(r, code))
        ),
        calculated: nameArg.value,
      }
    }
  }

  return undefined
}
