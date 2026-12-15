import { LayoutPanel, LayoutPanelHeader } from '@src/components/layout/Panel'
import type { AreaProps } from '@src/lib/workspaces/registry/contract'

type PaneFrameProps = Pick<AreaProps, 'layout' | 'onClose'>

export function ZookeeperPaneFrame({
  layout,
  onClose,
  menu,
  children,
}: PaneFrameProps & {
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
