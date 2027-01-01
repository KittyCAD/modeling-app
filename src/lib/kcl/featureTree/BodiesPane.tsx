import { useSignals } from '@preact/signals-react/runtime'
import { ContextMenuItem } from '@src/components/ContextMenu'
import { RowItemWithIconMenuAndToggle } from '@src/components/RowItemWithIconMenuAndToggle'
import { VisibilityToggle } from '@src/components/VisibilityToggle'
import { LayoutPanel, LayoutPanelHeader } from '@src/components/layout/Panel'
import { useModelingContext } from '@src/hooks/useModelingContext'
import type { KclManager } from '@src/lang/KclManager'
import type { ModelingMachineContextValue } from '@src/machines/modelingMachineContext'
import { toUtf16 } from '@src/lang/errors'
import { sourceRangeContains, sourceRangeFromRust } from '@src/lang/sourceRange'
import {
  type Artifact,
  getCodeRefsByArtifactId,
} from '@src/lang/std/artifactGraph'
import {
  type ArtifactGraph,
  type ExecState,
  getRootOperations,
  pathToNodeFromRustNodePath,
  type Program,
} from '@src/lang/wasm'
import { useSingletons } from '@src/lib/boot'
import { sendSelectionEvent } from '@src/lib/kcl/featureTree'
import { buildFeatureTreeBodies } from '@src/lib/kcl/featureTree/model'
import type { AreaTypeComponentProps } from '@src/lib/layout'
import {
  type HideOperation,
  indexHideOperations,
  onDelete,
  onHide,
  onUnhide,
} from '@src/lib/operations'
import { err } from '@src/lib/trap'
import type { Selection, Selections } from '@src/machines/modelingSharedTypes'
import { useMemo } from 'react'
import toast from 'react-hot-toast'

type SolidArtifact = Artifact & { type: 'compositeSolid' | 'sweep' | 'pattern' }

type BodiesHost = Pick<
  ModelingMachineContextValue,
  'actor' | 'context' | 'send'
> & {
  kclManager: KclManager
  readOnly: boolean
}

export function BodiesPane(props: AreaTypeComponentProps) {
  const { kclManager } = useSingletons()
  const modeling = useModelingContext()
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
      />
      <BodiesContents host={{ ...modeling, kclManager, readOnly: false }} />
    </LayoutPanel>
  )
}

export function BodiesContents({ host }: { host: BodiesHost }) {
  useSignals()
  const execState = host.kclManager.execStateSignal.value
  const hideOperations = useMemo(
    () => indexHideOperations(execState.operations),
    [execState.operations]
  )
  const bodies = buildFeatureTreeBodies(execState.artifactGraph, hideOperations)
  return (
    <section className="overflow-auto mr-1 pb-8">
      <ul>
        {bodies.map(({ id, ...props }, i) => (
          <BodyItem key={id || i} {...props} host={host} />
        ))}
      </ul>
    </section>
  )
}

function BodyItem({
  label,
  artifact,
  artifactGraph,
  hideOperation,
  engineEntityId,
  patternIndex,
  host,
}: {
  label: string
  artifact: SolidArtifact
  artifactGraph: ArtifactGraph
  hideOperation?: HideOperation
  engineEntityId?: string
  patternIndex?: number
  host: BodiesHost
}) {
  const {
    kclManager,
    readOnly,
    actor: modelingActor,
    context: modelingContext,
    send: modelingSend,
  } = host

  const sourceRange = sourceRangeFromRust(artifact.codeRef.range)
  const codeRef = getCodeRefsByArtifactId(artifact.id, artifactGraph)?.[0] ?? {
    range: sourceRange,
    pathToNode: [],
  }
  const source =
    artifact.type === 'pattern'
      ? artifactGraph.get(artifact.sourceId)
      : undefined
  const solidPattern =
    source?.type === 'sweep' ||
    source?.type === 'compositeSolid' ||
    (source?.type === 'path' && source.sweepId)
  const selection: Selection = {
    entityRef:
      engineEntityId && solidPattern
        ? { type: 'solid3d', solid3d_id: engineEntityId }
        : undefined,
    artifact,
    codeRef,
    ...(engineEntityId ? { engineEntityId } : {}),
    ...(patternIndex !== undefined ? { patternIndex } : {}),
  }
  const commandObjects = (): Selections => ({
    graphSelections: [
      bodyCommandTarget(
        selection,
        kclManager.ast,
        kclManager.execStateSignal.value
      ),
    ],
    otherSelections: [],
  })

  const isSelected = engineEntityId
    ? modelingContext.selectionRanges.graphSelections.some(
        (selection) => selection.engineEntityId === engineEntityId
      )
    : kclManager.editorState.selection.main.from >=
        toUtf16(sourceRange[0], kclManager.code) &&
      kclManager.editorState.selection.main.to <=
        toUtf16(sourceRange[1], kclManager.code)
  const onSelect = () => {
    if (readOnly) return
    if (engineEntityId) {
      modelingSend({
        type: 'Set selection',
        data: {
          selectionType: 'singleCodeCursor',
          selection,
        },
      })
      return
    }

    sendSelectionEvent({
      targetArtifact: artifact,
      sourceRange,
      kclManager,
      modelingSend,
    })
  }
  const handleDelete = () => {
    onSelect()
    onDelete({
      modelingActor,
      objects: commandObjects(),
    })
  }

  return (
    <li className="px-1 py-0.5 group/visibilityToggle">
      <RowItemWithIconMenuAndToggle
        icon="body"
        onClick={onSelect}
        onContextMenu={() => onSelect()}
        isSelected={isSelected}
        menuItems={
          readOnly
            ? []
            : [
                <ContextMenuItem
                  onClick={handleDelete}
                  data-testid="context-menu-delete"
                >
                  Delete
                </ContextMenuItem>,
              ]
        }
        Toggle={
          !readOnly && (
            <VisibilityToggle
              visible={hideOperation === undefined}
              onVisibilityChange={() => {
                if (hideOperation === undefined) {
                  onHide({
                    ast: kclManager.ast,
                    artifactGraph: kclManager.artifactGraph,
                    modelingActor,
                    objects: commandObjects(),
                  })
                } else {
                  onUnhide({
                    hideOperation,
                    targetArtifact: artifact,
                    kclManager,
                  })
                    .then((result) => {
                      if (err(result)) {
                        toast.error(result.message || 'Error while unhiding.')
                      }
                    })
                    .catch((e) => {
                      toast.error(e.message || 'Error while unhiding.')
                    })
                }
              }}
            />
          )
        }
      >
        {label}
      </RowItemWithIconMenuAndToggle>
    </li>
  )
}

// A sweep created in a function points at a local extrusion. Hide and Delete
// need the name of the particular call that returned this body at file scope.
function bodyCommandTarget(
  selection: Selection,
  ast: Program,
  state: ExecState
): Selection {
  const body = selection.artifact
  if (body?.type !== 'sweep' || body.consumed) return selection
  for (const op of getRootOperations(state.operations)) {
    if (
      op.type !== 'GroupBegin' ||
      op.group.type !== 'FunctionCall' ||
      !sourceRangeContains(op.group.functionSourceRange, body.codeRef.range)
    ) {
      continue
    }
    const first = op.nodePath.steps[0]
    if (first?.type !== 'ProgramBodyItem') continue
    const stmt = ast.body[first.index]
    if (stmt?.type !== 'VariableDeclaration') continue
    const { id, init } = stmt.declaration
    if (
      init.type !== 'CallExpressionKw' ||
      init.start !== op.sourceRange[0] ||
      init.end !== op.sourceRange[1]
    ) {
      continue
    }
    const result = state.variables[id.name]
    if (result?.type === 'Solid' && result.value.artifactId === body.id) {
      return {
        codeRef: {
          range: op.sourceRange,
          pathToNode: pathToNodeFromRustNodePath(op.nodePath),
        },
      }
    }
  }
  return selection
}
