import styles from './ModelingStatusBar.module.css'
import type { StatusBarItemType } from '@src/lib/statusBar/statusBarTypes'
import { useSignals } from '@preact/signals-react/runtime'
import { StatusBarFrame, StatusBarTextItem } from '@src/lib/statusBar/StatusBar'
import type { ModelingViewContext } from '@src/lib/kcl/registry/contract'
import { Fragment, Suspense, type ReactElement } from 'react'

// Keep viewport overlays clear when the controls wrap in a narrow Area.
function reserveFooterSpace(footer: HTMLElement) {
  const scene = footer.parentElement
  if (!scene) return
  const resize = () =>
    scene.style.setProperty(
      '--modeling-footer-height',
      footer.offsetHeight + 'px'
    )
  resize()
  const observer = new ResizeObserver(resize)
  observer.observe(footer)
  return () => {
    observer.disconnect()
    scene.style.removeProperty('--modeling-footer-height')
  }
}

/** A status contribution always receives the view whose footer contains it. */
export function ModelingStatusBar({
  context,
  workspace,
}: {
  context: ModelingViewContext
  workspace?: { backgroundColor?: string; forceDark: boolean }
}) {
  useSignals()
  const items = modelingStatusBarItems(context, workspace ? 'area' : 'view')
  const controls = (
    <>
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
    </>
  )
  if (workspace) {
    if (!items.start.length && !items.end.length) return null
    return (
      <footer
        aria-label="Modeling view status"
        ref={reserveFooterSpace}
        className={`${styles.footer}${workspace.forceDark ? ' dark' : ''}`}
        style={{ backgroundColor: workspace.backgroundColor }}
      >
        {controls}
      </footer>
    )
  }
  return (
    <StatusBarFrame label="Modeling view status" className="flex-wrap">
      {controls}
    </StatusBarFrame>
  )
}

type ModelingFooterItem =
  | Extract<StatusBarItemType, { element: 'text' }>
  | { id: string; component: () => ReactElement }

/** Standalone views own all items. In a workspace each item has one destination. */
export function modelingStatusBarItems(
  context?: ModelingViewContext,
  location: 'project' | 'area' | 'view' = 'view'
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
    if (location === 'project' && item.areaSide) continue
    const side =
      location === 'area'
        ? item.areaSide
        : location === 'project'
          ? (item.projectSide ?? item.side)
          : item.side
    if (!side || side === 'hidden') continue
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
