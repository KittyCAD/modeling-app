import { useIsFollowingZooKeeper } from '@src/lib/zookeeper/useFollowSession'
import { useSignals } from '@preact/signals-react/runtime'
import { LayoutPanel, LayoutPanelHeader } from '@src/components/layout/Panel'
import { useModelingContext } from '@src/hooks/useModelingContext'
import { useReliesOnEngine } from '@src/hooks/useReliesOnEngine'
import { useApp, useSingletons } from '@src/lib/boot'
import {
  NamedViewCreate,
  NamedViewsContents,
} from '@src/lib/kcl/namedViews/NamedViewsContents'
import {
  deleteNamedView,
  namedViewManagement,
} from '@src/lib/kcl/namedViews/management'
import {
  activateNamedView,
  activeViewSignal,
  isSketchSessionOpen,
  resetNamedViewSession,
} from '@src/lib/kcl/namedViews/legacyActivation'
import type { AreaTypeComponentProps } from '@src/lib/layout'
import { reportRejection } from '@src/lib/trap'

export {
  canManageNamedView,
  viewRows,
} from '@src/lib/kcl/namedViews/NamedViewsContents'

export function KclNamedViewsPane(props: AreaTypeComponentProps) {
  useSignals()
  const tracking = useIsFollowingZooKeeper()
  const app = useApp()
  const { kclManager } = useSingletons()
  const execState = kclManager.execStateSignal.value
  const cannotReachEngine = useReliesOnEngine(
    kclManager.isExecutingSignal.value ?? false
  )
  const { state } = useModelingContext()
  const disabled = cannotReachEngine || isSketchSessionOpen(state)
  const commandState = app.commands.useState()
  const management = namedViewManagement({
    model: kclManager,
    deleteView: (artifact) => deleteNamedView(kclManager, artifact),
    commands: app.commands,
    commandState,
    available: commandState.context.commands.some(
      (command) =>
        command.groupId === 'modeling' && command.name === 'Named View'
    ),
    active: activeViewSignal,
    reset: resetNamedViewSession,
    canEdit: () => !disabled,
  })
  return (
    <LayoutPanel
      inert={tracking}
      title={props.layout.label}
      id={`${props.layout.id}-pane`}
      className="border-none"
    >
      <LayoutPanelHeader
        id={props.layout.id}
        icon="namedView"
        title={props.layout.label}
        onClose={props.onClose}
        Menu={
          management && (
            <NamedViewCreate management={management} disabled={disabled} />
          )
        }
      />
      <NamedViewsContents
        execState={execState}
        active={activeViewSignal.value}
        activate={(target) => {
          activateNamedView({ target, kclManager }).catch(reportRejection)
        }}
        actionsDisabled={disabled || Boolean(management?.busy)}
        management={management}
      />
    </LayoutPanel>
  )
}
