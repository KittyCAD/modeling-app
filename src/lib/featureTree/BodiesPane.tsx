import { useSignals } from '@preact/signals-react/runtime'
import { ContextMenuItem } from '@src/components/ContextMenu'
import { RowItemWithIconMenuAndToggle } from '@src/components/RowItemWithIconMenuAndToggle'
import { CustomIcon } from '@src/components/CustomIcon'
import { FeatureTreeRow } from '@src/lib/sceneBrowser/FeatureTreeView'
import { VisibilityToggle } from '@src/components/VisibilityToggle'
import { LayoutPanel, LayoutPanelHeader } from '@src/components/layout/Panel'
import { useModelingContext } from '@src/hooks/useModelingContext'
import { toUtf16 } from '@src/lang/errors'
import { sourceRangeFromRust } from '@src/lang/sourceRange'
import {
  type Artifact,
  getCodeRefsByArtifactId,
} from '@src/lang/std/artifactGraph'
import type { ArtifactGraph } from '@src/lang/wasm'
import { useSingletons } from '@src/lib/boot'
import { sendSelectionEvent } from '@src/lib/featureTree'
import { buildFeatureTreeBodies } from '@src/lib/featureTree/model'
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
      <LegacyBodiesContents />
    </LayoutPanel>
  )
}

export interface BodiesHost {
  kclManager: ReturnType<typeof useSingletons>['kclManager']
  modelingActor: ReturnType<typeof useModelingContext>['actor']
  modelingContext: ReturnType<typeof useModelingContext>['context']
  modelingSend: ReturnType<typeof useModelingContext>['send']
  readOnly?: boolean
}

export function LegacyBodiesContents() {
  useSignals()
  const { kclManager } = useSingletons()
  const {
    actor: modelingActor,
    context: modelingContext,
    send: modelingSend,
  } = useModelingContext()
  const execState = kclManager.execStateSignal.value
  const hideOperations = useMemo(
    () => indexHideOperations(execState.operations),
    [execState.operations]
  )
  const bodies = buildFeatureTreeBodies(execState.artifactGraph, hideOperations)
  return (
    <section className="overflow-auto mr-1 pb-8">
      <ul>
        {bodies.map(({ id, ...props }, index) => (
          <BodyItem
            key={id || index}
            {...props}
            host={{ kclManager, modelingActor, modelingContext, modelingSend }}
          />
        ))}
      </ul>
    </section>
  )
}

export function BodyItem({
  host,
  rowId,
  label,
  artifact,
  artifactGraph,
  hideOperation,
  engineEntityId,
  patternIndex,
}: {
  host: BodiesHost
  rowId?: string
  label: string
  artifact: SolidArtifact
  artifactGraph: ArtifactGraph
  hideOperation?: HideOperation
  engineEntityId?: string
  patternIndex?: number
}) {
  const { kclManager, modelingActor, modelingContext, modelingSend, readOnly } =
    host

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

  const menuItems = [
    <ContextMenuItem
      key="delete"
      onClick={handleDelete}
      data-testid="context-menu-delete"
    >
      Delete
    </ContextMenuItem>,
  ]
  const visibility = {
    visible: hideOperation === undefined,
    onVisibilityChange: () => {
      if (hideOperation === undefined) {
        onHide({
          ast: kclManager.ast,
          artifactGraph: kclManager.artifactGraph,
          modelingActor,
          objects: selections,
        })
      } else {
        onUnhide({ hideOperation, targetArtifact: artifact, kclManager })
          .then((result) => {
            if (err(result))
              toast.error(result.message || 'Error while unhiding.')
          })
          .catch((error) => {
            toast.error(error.message || 'Error while unhiding.')
          })
      }
    },
  }
  if (rowId)
    return (
      <FeatureTreeRow
        nodeId={rowId}
        label={label}
        disabled={readOnly}
        icon={<CustomIcon name="body" className="w-5 h-5" />}
        onSelect={onSelect}
        onContextMenu={onSelect}
        menuItems={readOnly ? undefined : menuItems}
        visibility={readOnly ? undefined : visibility}
      />
    )

  return (
    <li className="px-1 py-0.5 group/visibilityToggle">
      <RowItemWithIconMenuAndToggle
        icon="body"
        onClick={onSelect}
        onContextMenu={onSelect}
        isSelected={isSelected}
        menuItems={menuItems}
        Toggle={<VisibilityToggle {...visibility} />}
      >
        {label}
      </RowItemWithIconMenuAndToggle>
    </li>
  )
}
