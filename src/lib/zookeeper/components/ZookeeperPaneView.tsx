import { LayoutPanel, LayoutPanelHeader } from '@src/components/layout/Panel'
import type { AreaTypeComponentProps } from '@src/lib/layout'

type PaneViewProps = Pick<AreaTypeComponentProps, 'layout' | 'onClose'>

export function ZookeeperPaneView({
  layout,
  onClose,
  menu,
  children,
}: PaneViewProps & {
  menu?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <LayoutPanel
      title={layout.label}
      id={`${layout.id}-pane`}
      className="border-none"
    >
      <LayoutPanelHeader
        id={layout.id}
        icon="sparkles"
        title="Zookeeper"
        onClose={onClose}
        Menu={menu}
      />
      {children}
    </LayoutPanel>
  )
}
