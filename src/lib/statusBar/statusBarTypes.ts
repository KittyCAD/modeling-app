import type { StatusContext } from '@src/lib/workspaces/WorkspaceStatus'
import type { CustomIconName } from '@src/components/CustomIcon'
import type { TooltipProps } from '@src/components/Tooltip'
import type { Location } from 'react-router-dom'

export type StatusBarItemType = {
  id: string
  arrangement?: {
    label: string
    icon: CustomIconName
  }
  'data-testid'?: string
  order?: number
  scopes?: readonly string[]
} & (
  | ({
      label: string
      hideLabel?: boolean
      className?: string
      toolTip?: Omit<TooltipProps, 'position'>
      icon?: CustomIconName
    } & (
      | {
          element: 'button'
          onClick: (event: React.MouseEvent<HTMLButtonElement>) => void
        }
      | {
          element: 'popover'
          popoverContent: React.ReactNode
        }
      | {
          element: 'link' | 'externalLink'
          href: string | ((location: Location) => string)
        }
      | {
          element: 'text'
        }
    ))
  | {
      component: React.FC<{ workspace?: StatusContext }>
    }
)
