import { addressForProjectDirectory } from '@src/lib/cloudProjects/runtime/paths'
import fsZds from '@src/lib/fs-zds'
import {
  FeatureTreeRows,
  OperationItemWrapper,
  getFeatureTreeValueDetail,
  OperationRow,
  type OpValueProps,
} from '@src/lib/kcl/featureTree/FeatureTreeRows'
export {
  OperationItemWrapper,
  getFeatureTreeValueDetail,
} from '@src/lib/kcl/featureTree/FeatureTreeRows'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type { ModulePath } from '@rust/kcl-lib/bindings/ModulePath'
import { ParseFailureNotice } from '@src/lib/kcl/featureTree/ParseFailureNotice'
import { EditorSelection } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import type { Editor } from '@src/lib/editors/registry/contract'
import type { Operation, OpKclValue } from '@rust/kcl-lib/bindings/Operation'
import type { PlaneName } from '@rust/kcl-lib/bindings/PlaneName'
import { ContextMenuItem } from '@src/components/ContextMenu'
import { CustomIcon } from '@src/components/CustomIcon'
import { selectSketchPlane } from '@src/hooks/useEngineConnectionSubscriptions'
import { useModelingContext } from '@src/hooks/useModelingContext'
import {
  findOperationArtifact,
  findOperationPlaneArtifact,
  isOffsetPlane,
} from '@src/lang/queryAst'
import { sourceRangeFromRust } from '@src/lang/sourceRange'
import {
  getArtifactFromRange,
  getFaceCodeRef,
} from '@src/lang/std/artifactGraph'
import { topLevelRange } from '@src/lang/util'
import {
  base64Decode,
  getAllOperations,
  ROOT_MODULE_ID,
  type SourceRange,
  type OperationsByModule,
  type Program,
} from '@src/lang/wasm'
import { useApp, useSingletons } from '@src/lib/boot'
import { selectCommand } from '@src/lib/commandUtils'
import { LEGACY_SKETCH_MODE_REMOVED_MESSAGE } from '@src/lib/constants'
import {
  buildOperationTree,
  findSameVisibleStdLibOperationAfterSourceChange,
  getOperationKey,
  type FunctionDefinition,
} from '@src/lib/kcl/featureTree/featureTreeOperationTree'
import {
  getFunctionCallNode,
  isFunctionCallOperation,
  prepareToEditFunctionCall,
  getOperationCalculatedDisplay,
  getOperationLabel,
  getOperationVariableName,
  getHideOperations,
  onHide,
  onUnhide,
  stdLibMap,
} from '@src/lib/operations'
import { projectRoute } from '@src/lib/navigation/paths'
import { defaultPlaneNameToKcl } from '@src/lib/planes'
import { err, isErr, reportRejection } from '@src/lib/trap'
import { isArray, isOverlap, uuidv4 } from '@src/lib/utils'
import { memo, use, useCallback, useMemo } from 'react'
import toast from 'react-hot-toast'

export { buildOperationTree } from '@src/lib/kcl/featureTree/featureTreeOperationTree'

import { useSignals } from '@preact/signals-react/runtime'
import type { SceneEntities } from '@src/clientSideScene/sceneEntities'
import type { SceneInfra } from '@src/clientSideScene/sceneInfra'
import { LayoutPanel, LayoutPanelHeader } from '@src/components/layout/Panel'
import Tooltip from '@src/components/Tooltip'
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
} from '@src/lib/kcl/featureTree'
import { buildFeatureTreeModel } from '@src/lib/kcl/featureTree/model'
import { FeatureTreeMenu } from '@src/lib/kcl/featureTree/FeatureTreeMenu'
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
import { routerService } from '@src/lib/navigation/registry/contract'

const sourceRangeKey = (range: SourceRange) => range.join(':')

export interface FeatureTreeRowHost {
  fileOperations: FileOperationsRegistryService
  revealSource: (range: SourceRange, sourceOnly?: boolean) => Promise<void>
  isOperationSelected?: (operation: Operation | FunctionDefinition) => boolean
  openModeling?: () => void
}

type Singletons = ReturnType<typeof useSingletons>
type StdLibCallOperation = Extract<
  Operation,
  {
    type: 'StdLibCall'
  }
>
export type SystemDeps = Pick<Singletons, 'kclManager'> & {
  activateEditSource?: () => boolean
  owningView?: {
    editor: Editor
    render: () => Promise<void>
    isCurrent: () => boolean
  }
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

export function getImportedFeatureTreeSourcePath(
  module: ModulePath | undefined,
  executingPath: string | null | undefined
): string | null {
  if (
    module?.type !== 'Local' ||
    !module.value ||
    module.value === executingPath
  )
    return null
  return module.value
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

export const FeatureTreePaneContents = memo(() => {
  useSignals()
  const app = useApp()
  const { layout, commands, settings, registry } = app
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
    (sourceRange: SourceRange, sourceOnly = false) => {
      if (sourceOnly && kclManager.isShiftDown) return
      if (sourceOnly) {
        modelingSend({
          type: 'Set selection',
          data: {
            selectionType: 'completeSelection',
            selection: { graphSelections: [], otherSelections: [] },
          },
        })
        const [from, to] = sourceRangeToUtf16(sourceRange, kclManager.code)
        const selection = EditorSelection.create([
          EditorSelection.range(from, to),
        ])
        kclManager.editorView.dispatch({
          selection,
          effects: EditorView.scrollIntoView(selection.main, { y: 'center' }),
        })
        kclManager.revealCodeSelection(selection)
        return
      }
      sendSelectionEvent({
        sourceRange,
        kclManager,
        modelingSend,
        currentSelection: modelingActor.getSnapshot().context.selectionRanges,
      })
    },
    [modelingSend, kclManager, modelingActor]
  )

  const project = app.project
  const revealSource = useCallback<FeatureTreeRowHost['revealSource']>(
    async (range, sourceOnly) => {
      const importedPath =
        project &&
        getImportedFeatureTreeSourcePath(
          kclManager.execState.filenames[range[2]],
          project.executingPath
        )
      layout.openPane(DefaultLayoutPaneID.Code)
      if (importedPath != null) {
        const router = registry.optional(routerService)
        if (!router?.isReady.peek()) return
        kclManager.pendingFeatureTreeSourceSelection = {
          path: importedPath,
          range,
        }
        if (!project) return
        const file = fsZds.relative(project.path, importedPath)
        await router.navigate(
          projectRoute(addressForProjectDirectory(project.path)) +
            '?' +
            new URLSearchParams({ file }).toString()
        )
        return
      }
      selectOperation(range, sourceOnly)
    },
    [kclManager, layout, project, registry, selectOperation]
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
      program={
        hasParseErrors ? kclManager.lastGoodAst : kclManager.astSignal.value
      }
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
})

export interface FeatureTreeContentProps {
  program?: Program | null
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
  selectOperation: (sourceRange: SourceRange, sourceOnly?: boolean) => void
  editorSelection: EditorSelection
}

export function FeatureTreeContents({
  program,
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
  const hasReference = useMemo(
    () =>
      hasParseErrors &&
      buildOperationTree(model.operations, ROOT_MODULE_ID, program).length > 0,
    [hasParseErrors, model.operations, program]
  )
  const visibilityOperations = useMemo(
    () => getHideOperations(getAllOperations(operations)),
    [operations]
  )
  const artifactGraph = systemDeps.kclManager.artifactGraph
  const sketchArtifactRanges = useMemo(() => {
    const ranges = new Set<string>()
    for (const artifact of artifactGraph.values()) {
      if (
        artifact.type !== 'sketchBlock' &&
        artifact.type !== 'sketchBlockConstraint'
      )
        continue
      const range = getFaceCodeRef(artifact)?.range
      if (range) ranges.add(sourceRangeKey(range))
    }
    return ranges
  }, [artifactGraph])

  return (
    <div className="relative">
      <section
        data-testid="feature-tree-scroller"
        className="absolute inset-0 p-1 box-border overflow-auto mr-1"
      >
        <>
          {running && (
            <div className="text-xs bg-primary/10 text-primary py-2 px-2 rounded flex-none mb-2 border border-primary/20">
              Updating feature tree...
            </div>
          )}
          <DefaultPlanes
            systemDeps={systemDeps}
            state={modelingState}
            send={modelingSend}
            openModeling={rowHost.openModeling}
            disabled={disablePlanes}
          />
          {hasUnrenderedChanges && !hasParseErrors && (
            <div className="text-sm bg-2 text-2 py-2 px-2 rounded flex flex-col gap-2 flex-none mb-2 border b-4">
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
            <ParseFailureNotice
              hasReference={hasReference}
              message={parseMessage}
              showError={showError}
              quickFix={quickFix}
            />
          )}
          <FeatureTreeRows
            operations={model.operations}
            program={program}
            renderDefinition={(definition) => (
              <FunctionDefinitionItem
                definition={definition}
                rowHost={rowHost}
                code={model.code}
                disabled={model.readOnly || sketchNoFace}
                onSelect={selectOperation}
                editorSelection={editorSelection}
              />
            )}
            code={model.code}
            liveActiveModuleId={liveActiveModuleId}
            renderRow={(row) => (
              <OperationItem
                {...row}
                rowHost={rowHost}
                code={model.code}
                isStaleReference={model.readOnly}
                sketchNoFace={sketchNoFace}
                systemDeps={systemDeps}
                modelingActor={modelingActor}
                engineCommandManager={engineCommandManager}
                onSelect={selectOperation}
                visibilityOperations={visibilityOperations}
                sketchArtifactRanges={sketchArtifactRanges}
                editorSelection={editorSelection}
                liveLatestOperationKey={liveLatestOperationKey}
              />
            )}
          />
        </>
      </section>
    </div>
  )
}

function FunctionDefinitionItem({
  definition,
  rowHost,
  code,
  disabled,
  onSelect,
  editorSelection,
}: Pick<OperationProps, 'rowHost' | 'code' | 'onSelect' | 'editorSelection'> & {
  definition: FunctionDefinition
  disabled: boolean
}) {
  const { name, sourceRange } = definition
  const [start, , moduleId] = sourceRange
  const cursor: SourceRange = [start, start, moduleId]
  const range = sourceRangeToUtf16(sourceRange, code)
  const selected =
    rowHost.isOperationSelected?.(definition) ??
    editorSelection.ranges.some(({ from, to }) =>
      isOverlap(range, topLevelRange(from, to))
    )
  function viewDefinition() {
    rowHost.revealSource(cursor).catch(reportRejection)
  }
  return (
    <OperationItemWrapper
      name={name}
      type="FunctionDefinition"
      icon="function"
      disabled={disabled}
      isSelected={selected}
      onClick={() => onSelect(cursor)}
      onDoubleClick={viewDefinition}
      menuItems={
        disabled
          ? undefined
          : [
              <ContextMenuItem onClick={viewDefinition} hotkey="Double click">
                View KCL source code
              </ContextMenuItem>,
            ]
      }
      Tooltip={
        <Tooltip
          position="bottom-left"
          wrapperClassName="left-0 right-0"
          contentClassName="text-sm max-w-full"
        >
          Function definition for {name}. Double-click to view the KCL.
        </Tooltip>
      }
    />
  )
}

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
  ) : type === 'FunctionCall' ? (
    <>
      Function call to {name}()
      {variableName ? ' assigned to ' + variableName : ''}
    </>
  ) : (
    <>{`${variableName ? '' : 'Unnamed '}${name}${variableName ? ` named ${variableName}` : ''}`}</>
  )
}

interface OperationProps {
  item: Operation
  rowHost: FeatureTreeRowHost
  code: string
  isStaleReference?: boolean
  sketchNoFace: boolean
  systemDeps: SystemDeps
  engineCommandManager: ConnectionManager
  modelingActor: ReturnType<typeof useModelingContext>['actor']
  onSelect: (sourceRange: SourceRange, sourceOnly?: boolean) => void
  visibilityOperations: Operation[]
  sketchArtifactRanges?: ReadonlySet<string>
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
  modelingActor,
  openModeling,
  selectOperation,
  systemDeps,
}: {
  operation: Operation
  artifact: ReturnType<typeof getArtifactFromRange> | undefined
  commandBarActor: CommandBarActorType
  modelingActor: OperationProps['modelingActor']
  openModeling?: FeatureTreeRowHost['openModeling']
  selectOperation: () => Promise<void>
  systemDeps: SystemDeps
}) {
  await selectOperation()

  if (isFunctionCallOperation(operation)) {
    if (!systemDeps.owningView) {
      return Promise.reject(
        new Error('Function call editing is unavailable in this view.')
      )
    }
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: systemDeps.kclManager,
      owningView: systemDeps.owningView,
    })
    if (isErr(edit)) return Promise.reject(edit)
    openModeling?.()
    commandBarActor.send({
      type: 'Select command',
      data: {
        command: { ...edit.command, machineActor: modelingActor },
        argDefaultValues: edit.argDefaultValues,
      },
    })
    return
  }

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
    ast: systemDeps.kclManager.ast,
    artifactGraph: systemDeps.kclManager.artifactGraph,
    code: systemDeps.kclManager.code,
    commandBarActor,
    activateEditSource: systemDeps.activateEditSource,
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
  item: operation,
  rowHost,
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
  sketchArtifactRanges,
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
  const call = useMemo(() => {
    if (
      isModuleOwned ||
      isStaleReference ||
      !isFunctionCallOperation(operation) ||
      operation.sourceRange[2] !== ROOT_MODULE_ID
    ) {
      return undefined
    }
    return getFunctionCallNode(operation, ast, wasmInstance)
  }, [operation, ast, wasmInstance, isModuleOwned, isStaleReference])
  const unresolvedCall =
    !isModuleOwned &&
    !isStaleReference &&
    isFunctionCallOperation(operation) &&
    operation.sourceRange[2] === ROOT_MODULE_ID &&
    !call
  const item = useMemo(
    () =>
      call && isFunctionCallOperation(operation)
        ? { ...operation, sourceRange: topLevelRange(call.start, call.end) }
        : operation,
    [operation, call]
  )
  const movedCall =
    isFunctionCallOperation(operation) &&
    isFunctionCallOperation(item) &&
    item.sourceRange.some(
      (value, index) => value !== operation.sourceRange[index]
    )
  // Imported rows cannot select text in the active file.
  const sourceRange =
    !isModuleOwned &&
    'sourceRange' in item &&
    sourceRangeToUtf16(sourceRangeFromRust(item.sourceRange), kclManager.code)
  const artifactGraph = kclManager.artifactGraph
  const callOverlapsSketch = useMemo(
    () =>
      isFunctionCallOperation(item) &&
      (sketchArtifactRanges
        ? sketchArtifactRanges.has(sourceRangeKey(item.sourceRange))
        : ['sketchBlock', 'sketchBlockConstraint'].includes(
            getArtifactFromRange(item.sourceRange, artifactGraph)?.type ?? ''
          )),
    [item, artifactGraph, sketchArtifactRanges]
  )
  const unicodeBeforeCall =
    isFunctionCallOperation(item) &&
    sourceRange &&
    sourceRange[0] !== item.sourceRange[0]
  const cannotRemoveCall = unresolvedCall || movedCall || callOverlapsSketch
  const sourceOnlyCall = cannotRemoveCall || unicodeBeforeCall
  const staleObjectCommandReason = sourceOnlyCall
    ? 'This call cannot safely use cached geometry. Use the code editor for this command.'
    : undefined
  const name = getOperationLabel(item)
  const isLiveLatest = liveLatestOperationKey === getOperationKey(operation)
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
    // Imported paths belong to a different AST. Only declarations carry
    // their variable name directly on the operation.
    if (isModuleOwned && item.type !== 'VariableDeclaration') {
      return undefined
    }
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
      if (unresolvedCall) {
        if (!kclManager.isShiftDown) {
          modelingActor.send({
            type: 'Set selection',
            data: {
              selectionType: 'completeSelection',
              selection: { graphSelections: [], otherSelections: [] },
            },
          })
        }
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
        onSelect(sourceRangeFromRust(item.sourceRange), sourceOnlyCall)
      }
    },
    [
      isModuleOwned,
      unresolvedCall,
      modelingActor,
      onSelect,
      item,
      sourceOnlyCall,
      kclManager,
    ]
  )

  const viewOperationSource = useCallback(
    async (providedSourceRange?: SourceRange) => {
      if (unresolvedCall && providedSourceRange === undefined) {
        toast.error('Render your changes before selecting this function call.')
        return
      }
      if (item.type === 'GroupEnd') {
        return
      }

      const range =
        providedSourceRange ??
        (item.type === 'ModuleInstance'
          ? [0, 0, item.moduleId]
          : item.sourceRange)
      if (providedSourceRange === undefined && sourceOnlyCall)
        await revealSource(range, true)
      else await revealSource(range)
    },
    [item, unresolvedCall, sourceOnlyCall, revealSource]
  )

  const enterEditFlow = useCallback(() => {
    if (isModuleOwned) {
      return
    }
    if (
      item.type === 'StdLibCall' ||
      item.type === 'VariableDeclaration' ||
      isFunctionCallOperation(item) ||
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
        !artifact.visualEditingDisabled &&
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
        operation,
        artifact,
        commandBarActor,
        modelingActor,
        openModeling: rowHost.openModeling,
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
    operation,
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
      const isCall = isFunctionCallOperation(operation)
      if (isCall && cannotRemoveCall) {
        toast.error('Remove this function call in the code editor.')
        return
      }
      const artifact = getArtifactFromRange(
        item.sourceRange,
        kclManager.artifactGraph
      )
      if (
        isCall &&
        (artifact?.type === 'sketchBlock' ||
          artifact?.type === 'sketchBlockConstraint')
      ) {
        toast.error('Remove this function call in the code editor.')
        return
      }
      sendDeleteCommand({
        artifact: artifact ?? undefined,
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
                  const [start, , moduleId] = item.group.functionSourceRange
                  viewOperationSource([start, start, moduleId]).catch(
                    reportRejection
                  )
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
        isFunctionCallOperation(item) ||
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
                  sourceOnlyCall ||
                  !(
                    (item.type === 'GroupBegin' &&
                      item.group.type === 'FunctionCall') ||
                    (item.type === 'StdLibCall' &&
                      stdLibMap[item.name]?.supportsAppearance)
                  )
                }
                disabledReason={staleObjectCommandReason}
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
                disabledReason={staleObjectCommandReason}
                disabled={
                  sourceOnlyCall ||
                  (item.type !== 'GroupBegin' &&
                    !stdLibMap[item.name]?.supportsTransform &&
                    !stdLibMap[item.name]?.supportsTranslate)
                }
              >
                Translate
              </ContextMenuItem>,
              <ContextMenuItem
                onClick={enterRotateFlow}
                data-testid="context-menu-set-rotate"
                disabledReason={staleObjectCommandReason}
                disabled={
                  sourceOnlyCall ||
                  (item.type !== 'GroupBegin' &&
                    !stdLibMap[item.name]?.supportsTransform &&
                    !stdLibMap[item.name]?.supportsRotate)
                }
              >
                Rotate
              </ContextMenuItem>,
              <ContextMenuItem
                onClick={enterScaleFlow}
                data-testid="context-menu-set-scale"
                disabledReason={staleObjectCommandReason}
                disabled={
                  sourceOnlyCall ||
                  (item.type !== 'GroupBegin' &&
                    !stdLibMap[item.name]?.supportsTransform &&
                    !stdLibMap[item.name]?.supportsScale)
                }
              >
                Scale
              </ContextMenuItem>,
              <ContextMenuItem
                onClick={enterCloneFlow}
                data-testid="context-menu-clone"
                disabledReason={staleObjectCommandReason}
                disabled={
                  sourceOnlyCall ||
                  (item.type !== 'GroupBegin' &&
                    !stdLibMap[item.name]?.supportsTransform)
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
                disabled={cannotRemoveCall}
                disabledReason={
                  cannotRemoveCall
                    ? 'This call cannot safely use cached geometry. Remove it in the code editor.'
                    : undefined
                }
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
    <OperationRow
      item={item}
      referenceModuleId={referenceModuleId}
      variableName={variableName}
      valueDetail={valueDetail}
      isNamedView={isNamedView}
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
              type={item.type === 'GroupBegin' ? item.group.type : item.type}
              isNamedView={isNamedView}
            />
          </Tooltip>
        )
      }
      menuItems={menuItems}
      onClick={
        isStaleReference || isModuleOwned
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

const DefaultPlanes = ({
  systemDeps,
  state: modelingState,
  send,
  openModeling,
  disabled = false,
}: {
  systemDeps: SystemDeps
  state: FeatureTreeContentProps['modelingState']
  send: FeatureTreeContentProps['modelingSend']
  openModeling?: () => void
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

  const defaultPlanes = rustContext.defaultPlanes
  if (!defaultPlanes) return null

  const planes = [
    {
      name: 'Front plane',
      id: defaultPlanes.xz,
      key: 'xz',
      customSuffix: (
        <div className="text-[color:var(--plane-label-xz)] font-bold text-xs">
          XZ
        </div>
      ),
    },
    {
      name: 'Top plane',
      id: defaultPlanes.xy,
      key: 'xy',
      customSuffix: (
        <div className="text-[color:var(--plane-label-xy)] font-bold text-xs">
          XY
        </div>
      ),
    },
    {
      name: 'Side plane',
      id: defaultPlanes.yz,
      key: 'yz',
      customSuffix: (
        <div className="text-[color:var(--plane-label-yz)] font-bold text-xs">
          YZ
        </div>
      ),
    },
  ] as const

  return (
    <div className="mb-2">
      {planes.map((plane) => (
        <OperationItemWrapper
          key={plane.key}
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
      <div className="border-t b-4/50 my-2" />
    </div>
  )
}
