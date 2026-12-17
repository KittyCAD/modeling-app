import styles from './AreaHeader.module.css'
import './WorkspaceTabs.module.css'
import { useGesture } from '@src/lib/dragging/gesture'
import { useState } from 'react'
import { useReducedMotion } from '@src/lib/settings/ReduceMotionContext'
import { posix } from '@chainner/node-path'
import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import { showsWorkspaceTabs } from '@src/lib/workspaces/tabActions'
import { reportRejection } from '@src/lib/trap'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import {
  isHomePreview,
  historyForTab,
  type WorkspaceTab,
} from '@src/lib/workspaces/tabs'
import { useApp } from '@src/lib/boot'
import { routerService } from '@src/registry/contracts/router'
import { WorkspaceTabLink } from '@src/lib/workspaces/WorkspaceTabLink'

const tabIcons = {
  global: 'layout',
  project: 'folder',
  file: 'file',
} as const

function tabLabel(tab: WorkspaceTab, showProject: boolean) {
  if (isHomePreview(tab)) return 'Home'
  if (tab.scope === 'global') return tab.label
  const project = tab.opening.project.value.metadata.title
  if (tab.scope !== 'file' || !tab.file) return project
  const name = posix.basename(tab.file)
  if (!showProject) return name
  const nested = posix.dirname(tab.file) === '.' ? '' : '../'
  return `${project}/${nested}${name}`
}

export function WorkspaceTabs() {
  const app = useApp()
  const reduceMotion = useReducedMotion()
  useSignals()
  const store = app.registry.optional(workspaceTabsService)
  const router = app.registry.optional(routerService)
  const drag = useGesture<number>(store?.items.value)
  const [preview, show] = useState<Map<string, number>>()
  const path = router?.location.value.pathname
  if (!store || !showsWorkspaceTabs(path)) return null

  const items = store.items.value
  const active = store.activeId.value
  const showProject =
    new Set(
      items.flatMap((tab) => (tab.scope === 'global' ? [] : [tab.opening]))
    ).size > 1

  return (
    <nav
      aria-label="Workspace tabs"
      className="flex min-w-0 items-center gap-1 [[data-app-logo]+&]:-ml-2 [-webkit-app-region:no-drag]"
    >
      <div className="scrollbar-hide flex min-w-0 self-stretch gap-1 overflow-x-auto px-2 pt-1">
        {items.map((tab) => {
          const label = tabLabel(tab, showProject)
          const selected = active === tab.id
          return (
            <div
              key={tab.id}
              style={{
                transform: 'translateX(' + (preview?.get(tab.id) ?? 0) + 'px)',
                transition:
                  preview && !reduceMotion
                    ? 'transform 140ms ease-out'
                    : 'none',
              }}
              className={`flex max-w-48 shrink-0 items-center pr-1 ${selected ? styles.activeTab + ' rounded-t-lg pb-1 text-default' : 'h-7 rounded-md text-2 hover:bg-3/50 hover:text-default'}`}
            >
              <WorkspaceTabLink
                tab={tab}
                aria-keyshortcuts="Alt+Shift+ArrowLeft Alt+Shift+ArrowRight"
                draggable={false}
                onPointerDown={(event) => {
                  const strip = event.currentTarget.parentElement?.parentElement
                  if (!strip || items.length < 2) return
                  const boxes = Array.from(strip.children).map((c) =>
                    c.getBoundingClientRect()
                  )
                  const from = items.indexOf(tab)
                  const orders = items.map((_, i) => {
                    const next = items.slice()
                    next.splice(i, 0, ...next.splice(from, 1))
                    let left = boxes[0].left
                    const offsets = new Map<string, number>()
                    const gap = boxes[1].left - boxes[0].right
                    for (const t of next) {
                      const box = boxes[items.indexOf(t)]
                      offsets.set(t.id, left - box.left)
                      left += box.width + gap
                    }
                    return offsets
                  })
                  const grab = event.clientX - boxes[from].left
                  const bounds = strip.getBoundingClientRect()
                  drag(event, {
                    candidates: (point) =>
                      point.y < bounds.top - 24 || point.y > bounds.bottom + 24
                        ? []
                        : orders.map((order, index) => ({
                            key: items[index].id,
                            value: index,
                            distance: Math.abs(
                              boxes[from].left +
                                (order.get(tab.id) ?? 0) +
                                grab -
                                point.x
                            ),
                          })),
                    preview: (index) =>
                      show(index === undefined ? undefined : orders[index]),
                    clear: () => show(undefined),
                    commit: (index) => store.reorder(tab.id, index),
                  })
                }}
                onKeyDown={(event) => {
                  if (
                    !event.altKey ||
                    !event.shiftKey ||
                    !['ArrowLeft', 'ArrowRight'].includes(event.key)
                  )
                    return
                  event.preventDefault()
                  store.reorder(
                    tab.id,
                    items.indexOf(tab) + (event.key === 'ArrowLeft' ? -1 : 1)
                  )
                }}
                to={tab.href}
                state={historyForTab(tab)}
                aria-current={selected ? 'page' : undefined}
                title={tab.scope === 'file' ? tab.file : label}
                className="flex touch-pan-y select-none h-full min-w-0 items-center gap-1.5 rounded px-2 text-sm font-medium !text-inherit no-underline focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-primary"
              >
                <CustomIcon
                  name={tabIcons[tab.scope]}
                  aria-hidden
                  className={`h-4 w-4 shrink-0 ${selected ? 'text-primary' : 'text-2'}`}
                />
                <span className="truncate">{label}</span>
              </WorkspaceTabLink>

              <button
                type="button"
                aria-label={`Close ${label} tab`}
                className="m-0 grid h-5 w-5 shrink-0 place-items-center rounded border-0 bg-transparent p-0 text-2 hover:bg-3 hover:text-default focus-visible:outline focus-visible:outline-primary"
                onClick={() =>
                  void store.closeTab(tab.id).catch(reportRejection)
                }
              >
                <CustomIcon name="close" aria-hidden className="h-4 w-4" />
              </button>
            </div>
          )
        })}
      </div>
      <button
        type="button"
        aria-label="New Home tab"
        title="New Home tab"
        className="m-0 grid h-7 w-7 shrink-0 place-items-center rounded-md border-0 bg-transparent p-0 text-2 hover:bg-3 hover:text-default focus-visible:outline focus-visible:outline-primary"
        onClick={() => void store.newTab().catch(reportRejection)}
      >
        <CustomIcon name="plus" aria-hidden className="h-5 w-5" />
      </button>
    </nav>
  )
}
