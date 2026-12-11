import { LayoutPanel, LayoutPanelHeader } from '@src/components/layout/Panel'
import { useResolvedTheme } from '@src/hooks/useResolvedTheme'
import { useSingletons } from '@src/lib/boot'
import { ExecutionLogs } from '@src/lib/kcl/logs/ExecutionLogs'
import type { AreaTypeComponentProps } from '@src/lib/layout'

export function LogsPane(props: AreaTypeComponentProps) {
  return (
    <LayoutPanel
      title={props.layout.label}
      id={`${props.layout.id}-pane`}
      className="border-none"
    >
      <LayoutPanelHeader
        id={props.layout.id}
        icon="logs"
        title={props.layout.label}
        Menu={null}
        onClose={props.onClose}
      />
      <LogsPaneContent />
    </LayoutPanel>
  )
}
export const LogsPaneContent = () => {
  const { kclManager } = useSingletons()
  const theme = useResolvedTheme()
  return (
    <ExecutionLogs messages={kclManager.logsSignal} readTheme={() => theme} />
  )
}
