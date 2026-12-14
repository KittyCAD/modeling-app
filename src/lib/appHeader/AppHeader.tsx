import { useSignals } from '@preact/signals-react/runtime'
import { APP_NAME } from '@src/lib/constants'
import type { AppHeaderItem } from '@src/lib/appHeader/registry/contract'
import type { ReadonlySignal } from '@preact/signals-core'
import {
  AppHeaderView,
  type AppHeaderAppearance,
} from '@src/lib/appHeader/AppHeaderView'
import { Fragment, type ReactNode } from 'react'

type HeaderContent = Pick<AppHeaderItem, 'id' | 'order'> & {
  content: ReactNode
}

const legacyItemClassName =
  'relative inline-flex h-7 min-w-7 items-center justify-center gap-1 rounded-md border border-chalkboard-30 bg-chalkboard-10/80 px-1 text-chalkboard-100 hover:border-chalkboard-40 hover:bg-chalkboard-10 dark:border-chalkboard-70 dark:bg-chalkboard-100/50 dark:text-chalkboard-10 dark:hover:border-chalkboard-60 dark:hover:bg-chalkboard-100 focus-visible:outline-appForeground active:border-primary disabled:cursor-default disabled:opacity-70'

const projectShellItemClassName =
  'relative inline-flex h-7 min-w-7 items-center justify-center gap-1 rounded-md border b-4 bg-2 px-1 text-default hover:bg-3 focus-visible:outline-appForeground active:border-primary disabled:cursor-default disabled:opacity-70'

function renderAppHeaderItems(
  items: readonly AppHeaderItem[],
  hostItems: readonly HeaderContent[],
  itemClassName: string
) {
  return [
    ...hostItems,
    ...items.map(({ id, order, Component }) => ({
      id,
      order,
      content: <Component className={itemClassName} />,
    })),
  ]
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .map(({ id, content }) => <Fragment key={id}>{content}</Fragment>)
}

export interface AppHeaderItems {
  start: ReadonlySignal<readonly AppHeaderItem[]>
  end: ReadonlySignal<readonly AppHeaderItem[]>
}

export interface AppHeaderProps {
  className?: string
  showAppTitle?: boolean
  appearance?: AppHeaderAppearance
  style?: React.CSSProperties
}

export const AppHeader = ({
  items,
  className = '',
  style,
  showAppTitle = true,
  appearance = 'legacy',
}: AppHeaderProps & { items: AppHeaderItems }) => {
  useSignals()
  const projectShell = appearance === 'project-shell'
  return (
    <AppHeaderView
      appearance={appearance}
      start={renderAppHeaderItems(
        items.start.value,
        [
          {
            id: 'app.title',
            content: showAppTitle && (
              <span
                className="hidden self-center px-2 select-none cursor-default text-sm text-chalkboard-110 dark:text-chalkboard-20 whitespace-nowrap lg:block"
                data-testid="project-name"
              >
                {APP_NAME}
              </span>
            ),
          },
        ],
        projectShell ? projectShellItemClassName : 'self-center'
      )}
      end={renderAppHeaderItems(
        items.end.value,
        [],
        projectShell ? projectShellItemClassName : legacyItemClassName
      )}
      className={className}
      style={style}
    />
  )
}
