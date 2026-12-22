import { createPath, Link, type LinkProps } from 'react-router-dom'
import { useApp } from '@src/lib/boot'
import { reportRejection } from '@src/lib/trap'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import {
  canAnimateTabs,
  transitionTab,
} from '@src/lib/workspaces/tabTransition'
import type { WorkspaceTab } from '@src/lib/workspaces/tabs'
import { routerService } from '@src/registry/contracts/router'

/** Keep normal link behavior for browser gestures and non-animated navigation. */
export function WorkspaceTabLink({
  tab,
  to,
  state,
  replace,
  ...props
}: Omit<LinkProps, 'to'> & { tab?: WorkspaceTab; to: string }) {
  const { registry } = useApp()
  return (
    <Link
      {...props}
      to={to}
      state={state}
      replace={replace}
      onClick={(event) => {
        props.onClick?.(event)
        if (
          (props.target && props.target !== '_self') ||
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey ||
          !canAnimateTabs()
        )
          return
        const tabs = registry.optional(workspaceTabsService)
        const router = registry.optional(routerService)
        if (!tabs || !router || (tab && tab.id === tabs.activeId.peek())) return
        event.preventDefault()
        void transitionTab(tabs, tab ?? 'new', () =>
          router.navigate(to, {
            state,
            replace: replace ?? createPath(router.location.peek()) === to,
          })
        ).catch(reportRejection)
      }}
    />
  )
}
