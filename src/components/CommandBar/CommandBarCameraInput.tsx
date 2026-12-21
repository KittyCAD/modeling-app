import { useSignals } from '@preact/signals-react/runtime'
import { CommandCameraInput } from '@src/components/CommandBar/CommandCameraInput'
import type { SceneInput } from '@src/lib/kcl/scene/controls'
import { useApp } from '@src/lib/boot'
import type { CommandArgument } from '@src/lib/commandTypes'

function CommandBarCameraInput({
  arg,
  onSubmit,
  executingEditor,
}: {
  arg: CommandArgument<unknown> & { inputType: 'camera'; name: string }
  onSubmit: (value: unknown) => void
  executingEditor: Pick<SceneInput, 'sceneInfra'>
}) {
  const { commands } = useApp()
  useSignals()
  const { argumentsToSubmit } = commands.context.value

  return (
    <div className="p-4">
      <CommandCameraInput
        controls={executingEditor.sceneInfra.camControls}
        saved={Boolean(argumentsToSubmit[arg.name])}
        onChange={onSubmit}
      />
    </div>
  )
}

export default CommandBarCameraInput
