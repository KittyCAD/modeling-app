import { useModelingContext } from '@src/hooks/useModelingContext'
import { useApp, useSingletons } from '@src/lib/boot'
import { DebugContents } from '@src/lib/kcl/debug/DebugContents'
import { LayoutPanel, LayoutPanelHeader } from '@src/components/layout/Panel'
import type { AreaTypeComponentProps } from '@src/lib/layout'

export function DebugPane(props: AreaTypeComponentProps) {
  return (
    <LayoutPanel
      title={props.layout.label}
      id={`${props.layout.id}-pane`}
      className="border-none"
    >
      <LayoutPanelHeader
        id={props.layout.id}
        icon="bug"
        title={props.layout.label}
        Menu={null}
        onClose={props.onClose}
      />
      <DebugPaneContent />
    </LayoutPanel>
  )
}

export function DebugPaneContent() {
  const { commands } = useApp()
  const { kclManager } = useSingletons()
  const { state, send } = useModelingContext()
  return (
    <DebugContents
      model={kclManager}
      commands={commands}
      state={state}
      send={send}
    />
  )
}
