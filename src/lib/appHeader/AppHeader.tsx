import { Fragment } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import { AccountDetailsContext } from '@src/lib/appHeader/AccountDetailsContext'
import { AppDetails, AppUtilities } from '@src/lib/appHeader/AppUtilities'
import {
  appHeaderEndItemsFacet,
  type AppHeaderItem,
  type HeaderCapability,
} from '@src/lib/appHeader/registry/contract'
import type { ReadonlySignal } from '@preact/signals-core'
import {
  AppHeaderView,
  type AppHeaderAppearance,
} from '@src/lib/appHeader/AppHeaderView'
const legacyItemClassName =
  'relative inline-flex h-7 min-w-7 items-center justify-center gap-1 rounded-md border border-chalkboard-30 bg-chalkboard-10/80 px-1 text-chalkboard-100 hover:border-chalkboard-40 hover:bg-chalkboard-10 dark:border-chalkboard-70 dark:bg-chalkboard-100/50 dark:text-chalkboard-10 dark:hover:border-chalkboard-60 dark:hover:bg-chalkboard-100 focus-visible:outline-appForeground active:border-primary disabled:cursor-default disabled:opacity-70'

const workspaceItemClassName =
  'relative m-0 inline-flex h-7 min-w-7 shrink-0 items-center justify-center gap-1 rounded-md border-0 bg-transparent px-1.5 py-0 text-xs text-default hover:bg-black/5 dark:hover:bg-white/10 focus-visible:outline focus-visible:outline-primary disabled:cursor-default disabled:opacity-50'

/** Both workspace rows resolve contributions against the same active controller. */
export function renderWorkspaceItem(
  { id, Component, requires }: AppHeaderItem,
  capability?: HeaderCapability
) {
  if (!requires)
    return <Component key={id} className={workspaceItemClassName} />
  if (capability?.key !== requires) return null
  return (
    <Fragment key={id}>
      {capability.provide(<Component className={workspaceItemClassName} />)}
    </Fragment>
  )
}

export interface AppHeaderItems {
  start: ReadonlySignal<readonly AppHeaderItem[]>
  end: ReadonlySignal<readonly AppHeaderItem[]>
}

export interface AppHeaderProps {
  className?: string
  appearance?: AppHeaderAppearance
  style?: React.CSSProperties
}

export const AppHeader = ({
  items,
  capability,
  className = '',
  style,
  appearance = 'legacy',
}: AppHeaderProps & {
  items: AppHeaderItems
  capability?: HeaderCapability
}) => {
  useSignals()
  const workspace = appearance === 'workspace'
  function renderItems(
    items: readonly AppHeaderItem[],
    legacyClassName: string
  ) {
    return items.map((item) =>
      workspace ? (
        renderWorkspaceItem(item, capability)
      ) : (
        <item.Component key={item.id} className={legacyClassName} />
      )
    )
  }
  return (
    <AccountDetailsContext.Provider value={workspace ? <AppDetails /> : null}>
      <AppHeaderView
        appearance={appearance}
        start={renderItems(items.start.value, 'self-center')}
        end={renderItems(
          workspace
            ? appHeaderEndItemsFacet.combine([
                ...items.end.value.filter((item) => !item.workspacePlacement),
                { id: 'app.utilities', order: 950, Component: AppUtilities },
              ])
            : items.end.value,
          legacyItemClassName
        )}
        className={className}
        style={style}
      />
    </AccountDetailsContext.Provider>
  )
}
