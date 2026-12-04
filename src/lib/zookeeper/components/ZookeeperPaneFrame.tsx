import { createContext } from 'react'
import { LayoutPanel, LayoutPanelHeader } from '@src/components/layout/Panel'
import type { AreaTypeComponentProps } from '@src/lib/layout'

type PaneFrameProps = Pick<AreaTypeComponentProps, 'layout' | 'onClose'>

export const ZookeeperPaneDock = createContext<PaneFrameProps | undefined>(
  undefined
)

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
