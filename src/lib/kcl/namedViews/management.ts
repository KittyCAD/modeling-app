import type { DeletionModel } from '@src/lang/modifyAst/deleteSelection'
import type { Artifact } from '@src/lang/wasm'
import type { InteractionInputs } from '@src/lib/kcl/modeling/inputs'
import type { ModelingResults } from '@src/lib/kcl/execution/results'
import type { CommandSystemService } from '@src/registry/contracts/commands'
import { deleteOperation } from '@src/lang/modifyAst/deleteSelection'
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
  model: DeletionModel,
  artifact: Extract<Artifact, { type: 'namedView' }>
) {
  return deleteOperation(model, artifact.codeRef.range, artifact)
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
  model: Pick<InteractionInputs, 'rustContext'> &
    Pick<ModelingResults, 'execState' | 'code' | 'ast'>
  deleteView: (
    artifact: Extract<Artifact, { type: 'namedView' }>
  ) => Promise<unknown>
  commands: CommandSystemService
  available: boolean
  commandState: Pick<
    CommandSystemService['context']['value'],
    'selectedCommand' | 'argumentsToSubmit'
  >
  active: ReadonlySignal<ActiveView | null>
  reset: () => void
  canEdit: () => boolean
  focus?: () => void
}): NamedViewManagement | undefined {
  const { selectedCommand, argumentsToSubmit } = commandState
  if (!available) return
  return {
    busy:
      selectedCommand?.name === 'Named View' &&
      Boolean(argumentsToSubmit.nodeToEdit),
    create: () => {
      if (!canEdit()) return
      focus()
      selectCommand(commands, { name: 'Named View', groupId: 'modeling' })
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
          commands.send(event)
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
      deleteView(artifact)
        .then((result) => {
          if (result instanceof Error) toast.error(result.message)
        })
        .catch((reason: unknown) => {
          toast.error(
            reason instanceof Error
              ? reason.message
              : `Could not remove “${view.artifact.name}”.`
          )
        })
    },
  }
}
