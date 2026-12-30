import type {
  ControllerTarget,
  ModelingController,
} from '@src/lib/kcl/modeling/interaction'

/** Resolve the view when the user invokes a shortcut or toolbar action. */
export function bindViewCommand(editor: () => ControllerTarget | undefined) {
  return (apply: (view: ModelingController) => void): true | Error => {
    const controller = editor()?.controller
    if (!controller) return new Error('No active modeling context')
    apply(controller)
    return true
  }
}
