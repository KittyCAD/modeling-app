import { useProjectEditingLocked } from '@src/lib/zookeeper/useProjectEditingLocked'
import type { PropsOf } from '@headlessui/react/dist/types'
import { useSignals } from '@preact/signals-react/runtime'
import { ContextMenuItem } from '@src/components/ContextMenu'
import { RowItemWithIconMenuAndToggle } from '@src/components/RowItemWithIconMenuAndToggle'
import { VisibilityToggle } from '@src/components/VisibilityToggle'
import { LayoutPanel, LayoutPanelHeader } from '@src/components/layout/Panel'
import { useModelingContext } from '@src/hooks/useModelingContext'
import { toUtf16 } from '@src/lang/errors'
import { sourceRangeFromRust } from '@src/lang/sourceRange'
import {
  type Artifact,
  getBodiesFromArtifactGraph,
  getCodeRefsByArtifactId,
} from '@src/lang/std/artifactGraph'
import type { ArtifactGraph } from '@src/lang/wasm'
import { useSingletons } from '@src/lib/boot'
import { sendSelectionEvent } from '@src/lib/featureTree'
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

export function BodiesPane(props: AreaTypeComponentProps) {
  useSignals()
  const { kclManager } = useSingletons()
  const execState = kclManager.execStateSignal.value
  const artifactGraph = execState.artifactGraph
  const operations = execState.operations
  const hideOperations = useMemo(
    () => indexHideOperations(operations),
    [operations]
  )
  const bodies = getBodiesFromArtifactGraph(artifactGraph)
  const bodiesWithProps: Map<string, PropsOf<typeof BodyItem>> = new Map()

  let i = 0
  for (const [id, artifact] of bodies) {
    const patternIndex =
      artifact.type === 'pattern'
        ? Math.max(0, artifact.copyIds.indexOf(id) + 1)
        : undefined
    const hideOperation =
      hideOperations.get(id) ??
      (artifact.type === 'pattern' && patternIndex === 0
        ? hideOperations.get(artifact.sourceId)
        : undefined)
    bodiesWithProps.set(id, {
      artifact,
      artifactGraph,
      label: `Body ${i + 1}`,
      hideOperation,
      engineEntityId: artifact.type === 'pattern' ? id : undefined,
      patternIndex,
    })
    i++
  }

  const editingLocked = useProjectEditingLocked()
  return (
    <LayoutPanel
      inert={editingLocked}
      title={props.layout.label}
      id={`${props.layout.id}-pane`}
      className="border-none"
    >
      <LayoutPanelHeader
        id={props.layout.id}
        icon="model"
        title={props.layout.label}
      />
      {bodies && <BodiesList bodies={bodiesWithProps} />}
    </LayoutPanel>
  )
}

function BodiesList({
  bodies,
}: {
  bodies: Map<string, PropsOf<typeof BodyItem>>
}) {
  return (
    <section className="overflow-auto mr-1 pb-8">
      <ul>
        {Array.from(bodies.entries()).map(([id, props], i) => (
          <BodyItem key={id || i} {...props} />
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
}: {
  label: string
  artifact: SolidArtifact
  artifactGraph: ArtifactGraph
  hideOperation?: HideOperation
  engineEntityId?: string
  patternIndex?: number
}) {
  const { kclManager } = useSingletons()
  const {
    actor: modelingActor,
    context: modelingContext,
    send: modelingSend,
  } = useModelingContext()

  const sourceRange = sourceRangeFromRust(artifact.codeRef.range)
  const codeRef = getCodeRefsByArtifactId(artifact.id, artifactGraph)?.[0] ?? {
    range: sourceRange,
    pathToNode: [],
  }
  const selection: Selection = {
    artifact,
    codeRef,
    ...(engineEntityId ? { engineEntityId } : {}),
    ...(patternIndex !== undefined ? { patternIndex } : {}),
  }
  const selections: Selections = {
    graphSelections: [selection],
    otherSelections: [],
  }

  const isSelected = engineEntityId
    ? modelingContext.selectionRanges.graphSelections.some(
        (selection) => selection.engineEntityId === engineEntityId
      )
    : kclManager.editorState.selection.main.from >=
        toUtf16(sourceRange[0], kclManager.code) &&
      kclManager.editorState.selection.main.to <=
        toUtf16(sourceRange[1], kclManager.code)
  const onSelect = () => {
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
      sourceRange,
      kclManager,
      modelingSend,
    })
  }
  const handleDelete = () => {
    onSelect()
    onDelete({
      modelingActor,
      objects: selections,
    })
  }

  return (
    <li className="px-1 py-0.5 group/visibilityToggle">
      <RowItemWithIconMenuAndToggle
        icon="body"
        onClick={onSelect}
        onContextMenu={() => onSelect()}
        isSelected={isSelected}
        menuItems={[
          <ContextMenuItem
            onClick={handleDelete}
            data-testid="context-menu-delete"
          >
            Delete
          </ContextMenuItem>,
        ]}
        Toggle={
          <VisibilityToggle
            visible={hideOperation === undefined}
            onVisibilityChange={() => {
              if (hideOperation === undefined) {
                onHide({
                  ast: kclManager.ast,
                  artifactGraph: kclManager.artifactGraph,
                  modelingActor,
                  objects: selections,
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
        }
      >
        {label}
      </RowItemWithIconMenuAndToggle>
    </li>
  )
}
