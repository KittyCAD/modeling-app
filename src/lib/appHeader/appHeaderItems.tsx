import type { AppHeaderItem } from '@src/lib/appHeader/registry/contract'
import { Fragment, type ReactNode } from 'react'

type HeaderContent = Pick<AppHeaderItem, 'id' | 'order'> & {
  content: ReactNode
}

const itemClassName =
  'relative inline-flex h-7 min-w-7 items-center justify-center gap-1 rounded-md border b-4 bg-2 px-1 text-default hover:bg-3 focus-visible:outline-appForeground active:border-primary disabled:cursor-default disabled:opacity-70'

export function renderAppHeaderItems(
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
