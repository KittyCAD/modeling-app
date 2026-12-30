import { useSignals } from '@preact/signals-react/runtime'
import { useEffect, useRef } from 'react'
import {
  NamedViewCreate,
  NamedViewsContents,
} from '@src/lib/kcl/namedViews/NamedViewsContents'
import { namedViewManagement } from '@src/lib/kcl/namedViews/management'
import type { ModelingNamedViews } from '@src/lib/kcl/namedViews/modelingSession'
import type { MachineModelingOwner } from '@src/lib/kcl/machine/host'
import type { ModelingBehaviorContext } from '@src/lib/kcl/modeling/behavior'

export function ModelingNamedViewsPanel({
  views,
  showModeling,
  owner,
  context,
}: {
  views: ModelingNamedViews
  showModeling: () => boolean
  owner: Pick<
    MachineModelingOwner,
    | 'scene'
    | 'rust'
    | 'commands'
    | 'commandDefinitions'
    | 'deleteView'
    | 'attachCommandFocus'
  > & {
    commandSource: Pick<MachineModelingOwner['commandSource'], 'activate'>
    results: Pick<MachineModelingOwner['results'], 'code' | 'ast' | 'execState'>
  }
  context: ModelingBehaviorContext
}) {
  useSignals()
  const element = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (element.current) return owner.attachCommandFocus(element.current)
  }, [owner])
  const snapshot = owner.scene.runtime.sources.value
  const commandState = owner.commands.context.value
  const management = namedViewManagement({
    model: {
      rustContext: owner.rust,
      get execState() {
        return owner.results.execState
      },
      get ast() {
        return owner.results.ast
      },
      get code() {
        return owner.results.code
      },
    },
    deleteView: owner.deleteView,
    commands: owner.commands,
    commandState,
    available: owner.commandDefinitions.value.some(
      (command) =>
        command.groupId === 'modeling' && command.name === 'Named View'
    ),
    active: views.active,
    reset: views.resetForEdit,
    canEdit: () =>
      views.ready.peek() &&
      context.scene.peek() === owner.scene &&
      !!snapshot &&
      owner.scene.runtime.sources.peek() === snapshot &&
      !context.editor.readOnly.peek() &&
      !context.editor.signal.aborted &&
      owner.results.code === context.editor.contents.peek(),
    focus: owner.commandSource.activate,
  })
  const disabled = !views.ready.value || Boolean(management?.busy)
  return (
    <div className="h-full overflow-auto" ref={element}>
      {management && (
        <NamedViewCreate management={management} disabled={disabled} />
      )}
      <NamedViewsContents
        execState={views.execState.value}
        active={views.active.value}
        activate={views.activate}
        showModeling={showModeling}
        actionsDisabled={disabled}
        management={management}
      />
    </div>
  )
}
