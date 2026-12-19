import type { Artifact } from '@src/lang/wasm'
import type { KclManager } from '@src/lang/KclManager'
import type { CommandSystemService } from '@src/registry/contracts/commands'
import { sendDeleteCommand } from '@src/lib/kcl/featureTree'
import { selectCommand } from '@src/lib/commandUtils'
import {
  moduleKeyOf,
  isSameView,
  type ActiveView,
} from '@src/lib/kcl/namedViews/activation'
import { prepareNamedViewEditCommand } from '@src/lib/kclNamedViewEdit'
import { reportRejection, trap } from '@src/lib/trap'
import type { NamedViewManagement } from '@src/lib/kcl/namedViews/NamedViewsContents'
import type { ReadonlySignal } from '@preact/signals-core'
import toast from 'react-hot-toast'

/** Use the owning model's delete command for both the legacy pane and the project shell. */
export function deleteNamedView(
  model: KclManager,
  artifact: Extract<Artifact, { type: 'namedView' }>
) {
  return sendDeleteCommand({
    artifact,
    targetSourceRange: artifact.codeRef.range,
    systemDeps: {
      kclManager: model,
      rustContext: model.rustContext,
      sceneEntitiesManager: model.sceneEntitiesManager,
    },
  })
}

export function namedViewManagement({
  model,
  deleteView,
  commands,
  available,
  commandState,
  active,
  reset,
  canEdit,
  focus = () => {},
}: {
  model: Pick<KclManager, 'execState' | 'code' | 'ast' | 'rustContext'>
  deleteView: (
    artifact: Extract<Artifact, { type: 'namedView' }>
  ) => Promise<unknown>
  commands: CommandSystemService
  available: boolean
  commandState: ReturnType<CommandSystemService['useState']>
  active: ReadonlySignal<ActiveView | null>
  reset: () => void
  canEdit: () => boolean
  focus?: () => void
}): NamedViewManagement | undefined {
  const { selectedCommand, argumentsToSubmit } = commandState.context
  if (!available) return
  return {
    busy:
      selectedCommand?.name === 'Named View' &&
      Boolean(argumentsToSubmit.nodeToEdit),
    create: () => {
      if (!canEdit()) return
      focus()
      selectCommand(commands.actor, { name: 'Named View', groupId: 'modeling' })
    },
    edit: (view) => {
      const result = model.execState
      const code = model.code
      if (
        !canEdit() ||
        result.artifactGraph.get(view.artifact.id)?.type !== 'namedView'
      )
        return
      prepareNamedViewEditCommand({
        artifact: view.artifact,
        ast: model.ast,
        code,
        artifactGraph: result.artifactGraph,
        rustContext: model.rustContext,
      })
        .then((event) => {
          if (!canEdit() || model.execState !== result || model.code !== code)
            return
          if (trap(event)) return
          if (
            isSameView(active.peek(), {
              name: view.artifact.name,
              moduleKey: moduleKeyOf(view.modulePath),
            })
          )
            reset()
          focus()
          commands.actor.send(event)
        })
        .catch(reportRejection)
    },
    remove: (view) => {
      if (!canEdit()) return
      const artifact = model.execState.artifactGraph.get(view.artifact.id)
      if (artifact?.type !== 'namedView') {
        toast.error(`Could not find “${view.artifact.name}”.`)
        return
      }
      deleteView(artifact).catch((reason: unknown) => {
        toast.error(
          reason instanceof Error
            ? reason.message
            : `Could not remove “${view.artifact.name}”.`
        )
      })
    },
  }
}
