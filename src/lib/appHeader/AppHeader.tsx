import { useSignals } from '@preact/signals-react/runtime'
import { APP_NAME } from '@src/lib/constants'
import {
  type AppHeaderItem,
  appHeaderStartItemsFacet,
  appHeaderEndItemsFacet,
} from '@src/lib/appHeader/registry/contract'
import { AppHeaderView } from '@src/lib/appHeader/AppHeaderView'
import { useApp } from '@src/lib/boot'
import { Fragment, type ReactNode } from 'react'

type HeaderContent = Pick<AppHeaderItem, 'id' | 'order'> & {
  content: ReactNode
}

const itemClassName =
  'relative inline-flex h-7 min-w-7 items-center justify-center gap-1 rounded-md border border-chalkboard-30 bg-chalkboard-10/80 px-1 text-chalkboard-100 hover:border-chalkboard-40 hover:bg-chalkboard-10 dark:border-chalkboard-70 dark:bg-chalkboard-100/50 dark:text-chalkboard-10 dark:hover:border-chalkboard-60 dark:hover:bg-chalkboard-100 focus-visible:outline-appForeground active:border-primary disabled:cursor-default disabled:opacity-70'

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

interface AppHeaderProps {
  className?: string
  enableMenu?: boolean
  style?: React.CSSProperties
}

export const AppHeader = ({
  className = '',
  style,
  enableMenu = false,
}: AppHeaderProps) => {
  useSignals()
  const app = useApp()
  return (
    <AppHeaderView
      start={renderAppHeaderItems(
        app.registry.observe(appHeaderStartItemsFacet).value,
        [
          {
            id: 'app.title',
            content: !enableMenu && (
              <span
                className="hidden self-center px-2 select-none cursor-default text-sm text-chalkboard-110 dark:text-chalkboard-20 whitespace-nowrap lg:block"
                data-testid="project-name"
              >
                {APP_NAME}
              </span>
            ),
          },
        ],
        'self-center'
      )}
      end={renderAppHeaderItems(
        app.registry.observe(appHeaderEndItemsFacet).value,
        [],
        itemClassName
      )}
      className={className}
      style={style}
    />
  )
}
