import { useSignals } from '@preact/signals-react/runtime'
import { legacyLocalRendererHost } from '@src/clientSideScene/localRenderer/legacyHost'
import { useModelingContext } from '@src/hooks/useModelingContext'
import { getCodeRefsByArtifactId } from '@src/lang/std/artifactGraph'
import { useApp, useSingletons } from '@src/lib/boot'
import type { AreaTypeComponentProps } from '@src/lib/layout/types'
import { ModelTreeSurface } from '@src/lib/modelTree/ModelTreeSurface'
import { createSolidGeometry } from '@src/lib/modelTree/solidGeometry'
import { reportRejection } from '@src/lib/trap'
import type { Selection } from '@src/machines/modelingSharedTypes'
import { useEffect, useMemo } from 'react'

export default function LegacyModelTreePane({
  onClose,
}: AreaTypeComponentProps) {
  useSignals()
  const { kclManager: manager } = useSingletons()
  const app = useApp()
  const modeling = useModelingContext()
  const project = app.projectSignal.value
  const storage = project && app.projectSession.storageFor(project.path)
  const state = manager.execStateSignal.value
  const source = manager.codeSignal.value
  const path = manager.path
  const local = app.settings.get().modeling.useLocalRenderer.currentSignal.value
  const busy = manager.isExecutingSignal.value
  const stale =
    busy || manager.hasErrors() || manager.lastSuccessfulCode !== source
  const current = () =>
    !manager.isExecuting &&
    !manager.hasErrors() &&
    manager.execState === state &&
    manager.path === path &&
    manager.code === source &&
    manager.lastSuccessfulCode === source
  const geometry = useMemo(() => {
    if (!Object.keys(state.variables).length) {
      return undefined
    }
    const host = legacyLocalRendererHost(manager)
    return createSolidGeometry(host.commands, host.exportModel)
  }, [manager, state])
  const picks = modeling.context.selectionRanges.graphSelections
  const selected = useMemo(
    () =>
      new Set(
        picks.flatMap((pick) => {
          const ref = pick.entityRef
          const id =
            ref?.type === 'solid3d'
              ? ref.solid3d_id
              : (pick.engineTopologyFallback?.parentId ??
                pick.engineEntityId ??
                pick.artifact?.id)
          return id ? [id] : []
        })
      ),
    [picks]
  )
  useEffect(() => {
    if (
      !geometry ||
      !local ||
      stale ||
      !picks.length ||
      !picks.every((p) => p.entityRef?.type === 'solid3d')
    ) {
      return
    }
    let active = true
    void geometry
      .highlightLocal(
        [...selected],
        () => active && manager.execState === state
      )
      .catch(reportRejection)
    return () => {
      active = false
    }
  }, [local, stale, picks, selected, manager, state, geometry])
  return (
    <aside aria-label="Model tree pane" className="it-legacy-pane">
      <ModelTreeSurface
        key={path}
        source={manager.lastSuccessfulCode}
        program={manager.astSignal.value}
        variables={state.variables}
        executionError={manager.errorsSignal.value[0]}
        stale={stale}
        readOnly={storage ? !storage.writeAvailability.value.writable : false}
        close={() => onClose?.()}
        selectedBodies={selected}
        selectBodies={(ids) => {
          if (!current()) {
            return new Error(
              'Wait for the current 3D model to finish rendering.'
            )
          }
          const graphSelections = ids.map(
            (id): Selection => ({
              entityRef: { type: 'solid3d', solid3d_id: id },
              engineEntityId: id,
              artifact: state.artifactGraph.get(id),
              codeRef: getCodeRefsByArtifactId(id, state.artifactGraph)?.[0],
            })
          )
          modeling.send({
            type: 'Set selection',
            data: {
              selectionType: 'completeSelection',
              selection: { graphSelections, otherSelections: [] },
            },
          })
        }}
        save={(change) => {
          if (
            !current() ||
            storage?.writeAvailability.peek().writable === false
          ) {
            return new Error('Wait for writable, current KCL before editing.')
          }
          const editor = manager.editorState
          manager.updateCodeEditor(
            editor.changes(change).apply(editor.doc).toString(),
            {
              shouldAddToHistory: true,
              shouldExecute: true,
              shouldWriteToDisk: true,
            }
          )
        }}
        exportGeometry={async (items, signal) => {
          if (!geometry || !current()) {
            return Promise.reject(
              new Error('Wait for the current model before exporting.')
            )
          }
          return geometry.exportGeometry(
            items.flatMap((i) => (i.body ? [i.body] : [])),
            () => !signal.aborted && current()
          )
        }}
      />
    </aside>
  )
}
