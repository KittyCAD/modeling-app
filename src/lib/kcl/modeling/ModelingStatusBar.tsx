import type { StatusBarItemType } from '@src/components/StatusBar/statusBarTypes'
import { useSignals } from '@preact/signals-react/runtime'
import {
  StatusBarFrame,
  StatusBarTextItem,
} from '@src/components/StatusBar/StatusBar'
import type { ModelingViewContext } from '@src/lib/kcl/registry/contract'
import { Fragment, Suspense, type ReactElement } from 'react'

/** A status contribution always receives the view whose footer contains it. */
export function ModelingStatusBar({
  context,
}: {
  context: ModelingViewContext
}) {
  useSignals()
  const items = modelingStatusBarItems(context)
  return (
    <StatusBarFrame
      label="Modeling view status"
      className="flex-wrap b-3 bg-2 text-2"
    >
      {(['start', 'end'] as const).map((side) => (
        <div
          key={side}
          className="flex min-w-0 flex-wrap items-stretch"
          data-status-side={side}
        >
          {items[side].map((item) =>
            'component' in item ? (
              <Fragment key={item.id}>{item.component()}</Fragment>
            ) : (
              <StatusBarTextItem
                key={item.id}
                {...item}
                tooltipPosition={side === 'start' ? 'top-left' : 'top-right'}
              />
            )
          )}
        </div>
      ))}
    </StatusBarFrame>
  )
}

type ModelingFooterItem =
  | Extract<StatusBarItemType, { element: 'text' }>
  | (Pick<StatusBarItemType, 'id' | 'arrangement'> & {
      component: () => ReactElement
    })

/** Place the active Modeling view's items in the project-wide status bar. */
export function modelingStatusBarItems(context?: ModelingViewContext) {
  const sides: Record<'start' | 'end', ModelingFooterItem[]> = {
    start: [],
    end: [],
  }
  if (!context) return sides
  for (const item of context.statusItems.value.toSorted(
    (a, b) => a.order - b.order
  )) {
    const id = `modeling:${item.id}`
    if ('textItem' in item) {
      const text = item.textItem(context)
      if (text)
        sides[item.side].push({
          ...text,
          id,
          arrangement: item.arrangement ?? text.arrangement,
        })
    } else {
      const { Component } = item
      sides[item.side].push({
        id,
        arrangement: item.arrangement,
        component: () => (
          <Suspense fallback={null}>
            <Component context={context} />
          </Suspense>
        ),
      })
    }
  }
  return sides
}
