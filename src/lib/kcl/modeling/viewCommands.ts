import type { ModelingCmd, UnitLength } from '@kittycad/lib'
import type { WarningLevel } from '@rust/kcl-lib/bindings/WarningLevel'
import type {
  ModelingSceneAccess,
  ModelingViewContext,
} from '@src/lib/kcl/registry/contract'
import type { SelectionModel } from '@src/lib/kcl/scene/selection'
import { uuidv4 } from '@src/lib/utils'

/** Geometry queries address the displayed execution, which can remain valid after working-text edits. */
export function boundSceneCommands(
  context: Pick<ModelingViewContext, 'executor' | 'session'>,
  scene: ModelingSceneAccess | undefined,
  model: SelectionModel | null
) {
  const { editor } = context.executor
  const current = () =>
    !!scene &&
    !!model &&
    !editor.signal.aborted &&
    context.session.resource.peek() === scene &&
    scene.selection.model.peek() === model &&
    scene.isConnected() &&
    !scene.runtime.executing.peek() &&
    !scene.runtime.failed.peek()

  return async (command: ModelingCmd): Promise<unknown> => {
    if (!current() || !scene)
      return new Error(
        'The model changed. Wait for execution to finish and try again.'
      )
    const response = await scene.commands.sendSceneCommand({
      type: 'modeling_cmd_req',
      cmd_id: uuidv4(),
      cmd: command,
    })
    return current()
      ? response
      : new Error('The model changed before the request completed.')
  }
}

export function setViewFileUnits(
  context: Pick<ModelingViewContext, 'tools'>,
  unit: UnitLength
) {
  return context.tools.run('kcl.units', unit)
}

export function setViewExperimentalFeatures(
  context: Pick<ModelingViewContext, 'tools'>,
  level: WarningLevel
) {
  return context.tools.run('kcl.experimentalFeatures', level.type)
}
