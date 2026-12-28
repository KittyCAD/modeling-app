import type { FeatureTreeActions } from '@src/lib/kcl/featureTree/actions'
import type { ModelingEdit } from '@src/lang/modelingWorkflows'
import { useSignals } from '@preact/signals-react/runtime'
import { ContextMenuItem } from '@src/components/ContextMenu'
import { RowItemWithIconMenuAndToggle } from '@src/components/RowItemWithIconMenuAndToggle'
import { VisibilityToggle } from '@src/components/VisibilityToggle'
import type { ModelingResults } from '@src/lib/kcl/execution/results'
import type { SceneInput } from '@src/lib/kcl/scene/controls'
import { toUtf16 } from '@src/lang/errors'
import { sourceRangeFromRust } from '@src/lang/sourceRange'
import {
  type Artifact,
  getCodeRefsByArtifactId,
} from '@src/lang/std/artifactGraph'
import type { ArtifactGraph } from '@src/lang/wasm'
import { sendSelectionEvent } from '@src/lib/kcl/featureTree'
import { buildFeatureTreeBodies } from '@src/lib/kcl/featureTree/model'
import {
  type HideOperation,
  indexHideOperations,
  onUnhide,
} from '@src/lib/operations'
import { err } from '@src/lib/trap'
import type { Selection, Selections } from '@src/machines/modelingSharedTypes'
import { useMemo } from 'react'
import toast from 'react-hot-toast'

type SolidArtifact = Artifact & { type: 'compositeSolid' | 'sweep' | 'pattern' }

type BodiesHost = {
  actions: Pick<
    FeatureTreeActions,
    'selection' | 'select' | 'hide' | 'deleteObjects'
  >
  kclManager: ModelingEdit &
    Pick<SceneInput, 'isShiftDown'> &
    Pick<ModelingResults, 'artifactGraph' | 'ast' | 'execStateSignal'>
  readOnly: boolean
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
  useSignals()
  const { kclManager, readOnly, actions } = host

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
    ? actions.selection.value.graphSelections.some(
        (selection) => selection.engineEntityId === engineEntityId
      )
    : kclManager.source.editorState.selection.main.from >=
        toUtf16(sourceRange[0], kclManager.code) &&
      kclManager.source.editorState.selection.main.to <=
        toUtf16(sourceRange[1], kclManager.code)
  const onSelect = () => {
    if (readOnly) return
    if (engineEntityId) {
      actions.select({ selectionType: 'singleCodeCursor', selection })
      return
    }

    sendSelectionEvent({
      targetArtifact: artifact,
      sourceRange,
      kclManager,
      select: actions.select,
    })
  }
  const handleDelete = () => {
    onSelect()
    actions.deleteObjects(selections)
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
                  actions.hide(selections)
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
