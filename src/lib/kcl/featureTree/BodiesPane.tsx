import { useSignals } from '@preact/signals-react/runtime'
import { ContextMenuItem } from '@src/components/ContextMenu'
import { RowItemWithIconMenuAndToggle } from '@src/components/RowItemWithIconMenuAndToggle'
import { VisibilityToggle } from '@src/components/VisibilityToggle'
import { LayoutPanel, LayoutPanelHeader } from '@src/components/layout/Panel'
import { useModelingContext } from '@src/hooks/useModelingContext'
import type { KclManager } from '@src/lang/KclManager'
import type { ModelingMachineContextValue } from '@src/machines/modelingMachineContext'
import { toUtf16 } from '@src/lang/errors'
import { sourceRangeFromRust } from '@src/lang/sourceRange'
import {
  type Artifact,
  getCodeRefsByArtifactId,
} from '@src/lang/std/artifactGraph'
import type { ArtifactGraph } from '@src/lang/wasm'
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
  const selectedSolids = new Set<string>()
  for (const { entityRef } of host.context.selectionRanges.graphSelections) {
    if (entityRef?.type === 'solid3d') selectedSolids.add(entityRef.solid3d_id)
  }
  return (
    <section className="overflow-auto mr-1 pb-8">
      <ul>
        {bodies.map(({ id, ...props }, i) => (
          <BodyItem
            key={id || i}
            {...props}
            host={host}
            selectedSolids={selectedSolids}
          />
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
  selectedSolids,
  host,
}: {
  label: string
  artifact: SolidArtifact
  artifactGraph: ArtifactGraph
  hideOperation?: HideOperation
  engineEntityId?: string
  patternIndex?: number
  selectedSolids: ReadonlySet<string>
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
  const selections: Selections = {
    graphSelections: [selection],
    otherSelections: [],
  }

  const isSelected = engineEntityId
    ? modelingContext.selectionRanges.graphSelections.some(
        (selection) => selection.engineEntityId === engineEntityId
      )
    : selectedSolids.size > 0
      ? selectedSolids.has(artifact.id)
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
          )
        }
      >
        {label}
      </RowItemWithIconMenuAndToggle>
    </li>
  )
}
