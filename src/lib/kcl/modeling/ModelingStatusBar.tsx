import type { StatusBarItemType } from '@src/lib/statusBar/statusBarTypes'
import { useSignals } from '@preact/signals-react/runtime'
import { StatusBarFrame, StatusBarTextItem } from '@src/lib/statusBar/StatusBar'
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
    <StatusBarFrame label="Modeling view status" className="flex-wrap">
      {(['start', 'end'] as const).map((side) => (
        <div
          key={side}
          className="flex min-w-0 flex-wrap items-center gap-1"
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
  | { id: string; component: () => ReactElement }

/** Place the active Modeling view's items in the project-wide status bar. */
export function modelingStatusBarItems(
  context?: ModelingViewContext,
  location: 'project' | 'view' = 'view'
) {
  const sides: Record<'start' | 'end', ModelingFooterItem[]> = {
    start: [],
    end: [],
  }
  if (!context) return sides
  for (const item of context.statusItems.value.toSorted(
    (a, b) => a.order - b.order
  )) {
    const id = `modeling:${item.id}`
    const side =
      location === 'project' ? (item.projectSide ?? item.side) : item.side
    if (side === 'hidden') continue
    if ('textItem' in item) {
      const text = item.textItem(context)
      if (text) sides[side].push({ ...text, id })
    } else {
      const { Component } = item
      sides[side].push({
        id,
        component: () => (
          <Suspense fallback={null}>
            <Component context={context} projectBar={location === 'project'} />
          </Suspense>
        ),
      })
    }
  }
  return sides
}
