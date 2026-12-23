import { useSignals } from '@preact/signals-react/runtime'
import { AccountDetailsContext } from '@src/lib/appHeader/AccountDetailsContext'
import { AppDetails, AppUtilities } from '@src/lib/appHeader/AppUtilities'
import {
  appHeaderEndItemsFacet,
  type AppHeaderItem,
} from '@src/lib/appHeader/registry/contract'
import type { ReadonlySignal } from '@preact/signals-core'
import {
  AppHeaderView,
  type AppHeaderAppearance,
} from '@src/lib/appHeader/AppHeaderView'
const legacyItemClassName =
  'relative inline-flex h-7 min-w-7 items-center justify-center gap-1 rounded-md border border-chalkboard-30 bg-chalkboard-10/80 px-1 text-chalkboard-100 hover:border-chalkboard-40 hover:bg-chalkboard-10 dark:border-chalkboard-70 dark:bg-chalkboard-100/50 dark:text-chalkboard-10 dark:hover:border-chalkboard-60 dark:hover:bg-chalkboard-100 focus-visible:outline-appForeground active:border-primary disabled:cursor-default disabled:opacity-70'

export const projectShellItemClassName =
  'relative m-0 inline-flex h-7 min-w-7 shrink-0 items-center justify-center gap-1 rounded-md border-0 bg-transparent px-1.5 py-0 text-xs text-default hover:bg-black/5 dark:hover:bg-white/10 focus-visible:outline focus-visible:outline-primary disabled:cursor-default disabled:opacity-50'

function renderAppHeaderItems(
  items: readonly AppHeaderItem[],
  itemClassName: string
) {
  return items.map(({ id, Component }) => (
    <Component key={id} className={itemClassName} />
  ))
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
  className = '',
  style,
  appearance = 'legacy',
}: AppHeaderProps & { items: AppHeaderItems }) => {
  useSignals()
  const projectShell = appearance === 'project-shell'
  return (
    <AccountDetailsContext.Provider
      value={projectShell ? <AppDetails /> : null}
    >
      <AppHeaderView
        appearance={appearance}
        start={renderAppHeaderItems(
          items.start.value,
          projectShell ? projectShellItemClassName : 'self-center'
        )}
        end={renderAppHeaderItems(
          projectShell
            ? appHeaderEndItemsFacet.combine([
                ...items.end.value.filter((item) => !item.workspacePlacement),
                { id: 'app.utilities', order: 950, Component: AppUtilities },
              ])
            : items.end.value,
          projectShell ? projectShellItemClassName : legacyItemClassName
        )}
        className={className}
        style={style}
      />
    </AccountDetailsContext.Provider>
  )
}
