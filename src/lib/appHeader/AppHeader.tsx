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
  'relative inline-flex h-7 min-w-7 items-center justify-center gap-1 rounded-md border b-4 bg-2 px-1 text-default hover:bg-3 focus-visible:outline-appForeground active:border-primary disabled:cursor-default disabled:opacity-70'

function renderAppHeaderItems(
  items: readonly AppHeaderItem[],
  hostItems: readonly HeaderContent[]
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
  showAppTitle?: boolean
  nativeFileMenuCreated?: boolean
  style?: React.CSSProperties
}

export const AppHeader = ({
  className = '',
  style,
  showAppTitle = true,
  nativeFileMenuCreated = false,
}: AppHeaderProps) => {
  useSignals()
  const { registry } = useApp()
  return (
    <AppHeaderView
      start={renderAppHeaderItems(
        registry.observe(appHeaderStartItemsFacet).value,
        [
          {
            id: 'app.title',
            content: showAppTitle && (
              <span className="hidden self-center px-2 text-sm lg:block">
                {APP_NAME}
              </span>
            ),
          },
        ]
      )}
      end={renderAppHeaderItems(
        registry.observe(appHeaderEndItemsFacet).value,
        []
      )}
      className={className}
      nativeFileMenuCreated={nativeFileMenuCreated}
      style={style}
    />
  )
}
