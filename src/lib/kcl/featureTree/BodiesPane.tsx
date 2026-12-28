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
import type { ArtifactGraph, ArtifactVisibilityReader } from '@src/lang/wasm'
import { useSingletons } from '@src/lib/boot'
import { sendSelectionEvent } from '@src/lib/kcl/featureTree'
import { buildFeatureTreeBodies } from '@src/lib/kcl/featureTree/model'
import type { AreaTypeComponentProps } from '@src/lib/layout'
import { onDelete, onHide, onUnhide } from '@src/lib/operations'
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
  const { artifactGraph, operations } = host.kclManager.execStateSignal.value
  const reader = operations.featureTree
  const bodies = useMemo(
    () => buildFeatureTreeBodies(artifactGraph, reader),
    [artifactGraph, reader]
  )
  return (
    <section className="overflow-auto mr-1 pb-8">
      <ul>
        {bodies.map(({ id, ...props }, i) => (
          <BodyItem key={id || i} {...props} reader={reader} host={host} />
        ))}
      </ul>
    </section>
  )
}

function BodyItem({
  label,
  artifact,
  artifactGraph,
  hideId,
  reader,
  engineEntityId,
  patternIndex,
  host,
}: {
  label: string
  artifact: SolidArtifact
  artifactGraph: ArtifactGraph
  hideId?: string
  reader?: ArtifactVisibilityReader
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
              visible={hideId === undefined}
              onVisibilityChange={() => {
                const current = kclManager.execStateSignal.peek()
                if (
                  current.artifactGraph !== artifactGraph ||
                  current.operations.featureTree !== reader
                ) {
                  return
                }
                if (hideId === undefined) {
                  onHide({
                    ast: kclManager.ast,
                    artifactGraph: kclManager.artifactGraph,
                    modelingActor,
                    objects: selections,
                  })
                } else {
                  const hideOperation = reader?.getHideOperation(hideId)
                  if (!hideOperation) return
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
