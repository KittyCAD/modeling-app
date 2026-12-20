import { useGesture } from '@src/lib/dragging/useGesture'
import { tabCandidates, type TabDrop } from '@src/lib/workspaces/tabDrag'
import { useState } from 'react'
import { posix } from '@chainner/node-path'
import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import type { CapabilityOf } from 'plankton'
import { reportRejection } from '@src/lib/trap'
import type { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import {
  isHomePreview,
  historyForTab,
  type WorkspaceTab,
} from '@src/lib/workspaces/tabs'
import { WorkspaceTabLink } from '@src/lib/workspaces/WorkspaceTabLink'
import './WorkspaceTabs.module.css'

const tabIcons = {
  global: 'layout',
  project: 'folder',
  file: 'file',
} as const

function tabLabel(tab: WorkspaceTab, showProject: boolean) {
  if (isHomePreview(tab)) return 'Home'
  if (tab.scope === 'global') return tab.label
  const { metadata, version } = tab.opening.project.value
  const prefix = version ? `@${version.label} ` : ''
  const project = prefix + metadata.title
  if (tab.scope !== 'file' || !tab.file) return project
  const name = posix.basename(tab.file)
  if (!showProject) return prefix + name
  const nested = posix.dirname(tab.file) === '.' ? '' : '../'
  return `${project}/${nested}${name}`
}

type TabStrip = Pick<
  CapabilityOf<typeof workspaceTabsService>,
  'items' | 'activeId' | 'reorder' | 'newTab' | 'closeTab'
>

export function WorkspaceTabs({ store }: { store: TabStrip }) {
  useSignals()
  const items = store.items.value
  const drag = useGesture<TabDrop>(items)
  const [preview, show] = useState<TabDrop['offsets']>()
  const active = store.activeId.value
  const showProject =
    new Set(
      items.flatMap((tab) => (tab.scope === 'global' ? [] : [tab.opening]))
    ).size > 1

  return (
    <nav
      aria-label="Workspace tabs"
      className="flex min-w-0 items-center gap-1 [-webkit-app-region:no-drag]"
    >
      <div className="flex min-w-0 gap-1 overflow-x-auto py-0.5">
        {items.map((tab) => {
          const label = tabLabel(tab, showProject)
          const selected = active === tab.id
          return (
            <div
              key={tab.id}
              style={{
                transform: 'translateX(' + (preview?.get(tab.id) ?? 0) + 'px)',
                transition: preview ? 'transform 140ms ease-out' : 'none',
              }}
              className={`flex h-7 max-w-48 shrink-0 items-center rounded-md pr-1 ${selected ? 'bg-default text-default shadow-sm dark:!bg-white/15' : 'text-2 hover:bg-3/50 hover:text-default'}`}
            >
              <WorkspaceTabLink
                tab={tab}
                aria-keyshortcuts="Alt+Shift+ArrowLeft Alt+Shift+ArrowRight"
                draggable={false}
                onPointerDown={(event) => {
                  const strip = event.currentTarget.parentElement?.parentElement
                  if (!strip || items.length < 2) return
                  if (strip.children.length !== items.length) return
                  const tabs = items.map(({ id }, index) => ({
                    id,
                    box: strip.children[index].getBoundingClientRect(),
                  }))
                  drag(event, {
                    candidates: tabCandidates(
                      tabs,
                      items.indexOf(tab),
                      strip.getBoundingClientRect(),
                      event.clientX
                    ),
                    preview: (drop) => show(drop?.offsets),
                    clear: () => show(undefined),
                    commit: ({ index }) => store.reorder(tab.id, index),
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
