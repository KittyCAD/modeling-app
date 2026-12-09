import { useSignals } from '@preact/signals-react/runtime'
import { useApp } from '@src/lib/boot'
import { isDesktop } from '@src/lib/isDesktop'
import {
  type AppHeaderItem,
  appHeaderStartItemsFacet,
  appHeaderEndItemsFacet,
} from '@src/lib/appHeader/registry/contract'
import { Fragment, type CSSProperties, type ReactNode } from 'react'

type HeaderContent = Pick<AppHeaderItem, 'id' | 'order'> & {
  content: ReactNode
}

const itemClassName =
  'relative inline-flex h-7 min-w-7 items-center justify-center gap-1 rounded-md border b-4 bg-2 px-1 text-default hover:bg-3 focus-visible:outline-appForeground active:border-primary disabled:cursor-default disabled:opacity-70'

function renderItems(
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

/** Shared chrome owns native window spacing; extensions own the two action zones. */
export function AppHeaderView({
  startItems = [],
  endItems = [],
  className = '',
  style,
  nativeFileMenuCreated = false,
}: {
  startItems?: readonly HeaderContent[]
  endItems?: readonly HeaderContent[]
  className?: string
  style?: CSSProperties
  nativeFileMenuCreated?: boolean
}) {
  useSignals()
  const { registry } = useApp()
  const start = registry.observe(appHeaderStartItemsFacet).value
  const end = registry.observe(appHeaderEndItemsFacet).value
  return (
    <header
      id="app-header"
      data-testid="app-header"
      data-native-file-menu={nativeFileMenuCreated}
      className={`sticky top-0 z-40 flex w-full shrink-0 select-none items-stretch justify-between gap-2 border-b b-4 bg-2 px-2 ${isDesktop() ? '[-webkit-app-region:drag]' : ''} ${window.electron?.os.isMac ? 'pl-24' : ''} ${className}`}
      style={style}
    >
      <div
        data-testid="app-header-start"
        className="flex min-w-0 items-stretch gap-2"
      >
        {renderItems(start, startItems)}
      </div>
      <div
        data-testid="app-header-end"
        className="ml-auto flex shrink-0 items-center gap-2 py-1.5 [-webkit-app-region:no-drag]"
      >
        {renderItems(end, endItems)}
      </div>
    </header>
  )
}
