import kitt from '@public/kitt-8bit-winking.svg?url'
import styles from './AreaHeader.module.css'
import './WorkspaceTabs.module.css'
import { useGesture } from '@src/lib/dragging/useGesture'
import { tabCandidates, type TabDrop } from '@src/lib/workspaces/tabDrag'
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
} from 'react'
import { WorkspaceSelectionContext } from '@src/lib/workspaces/WorkspacePicker'
import { SearchablePicker } from '@src/lib/searchablePicker/SearchablePicker'
import { useReducedMotion } from '@src/lib/settings/ReduceMotionContext'
import { posix } from '@chainner/node-path'
import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import { importFileExtensions } from '@src/lang/wasmFileExtensions'
import { projectFileIcon } from '@src/lib/projectExplorer/fileIcon'
import { wasmPromiseFacet } from '@src/registry/contracts/wasm'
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

function tabIcon(tab: WorkspaceTab, importExtensions: string[]) {
  if (tab.scope === 'global') return 'layout'
  if (tab.scope === 'project') return 'folder'
  return projectFileIcon(posix.basename(tab.file ?? ''), importExtensions)
}

function TabIcon({
  name,
  selected,
  startReorder,
}: {
  name: ReturnType<typeof tabIcon>
  selected: boolean
  startReorder: (event: PointerEvent<HTMLElement>) => void
}) {
  const [clicks, setClicks] = useState(0)
  const icon = (
    <CustomIcon
      name={name}
      aria-hidden
      className={`h-4 w-4 shrink-0 ${selected ? 'text-primary' : 'text-2'}`}
    />
  )
  if (name !== 'fileBox') return icon
  if (clicks >= 10) {
    return (
      <img
        src={kitt}
        alt=""
        title="Kitt"
        draggable={false}
        className="h-5 w-4 shrink-0 object-contain"
      />
    )
  }
  return (
    <span
      aria-hidden
      className="flex shrink-0"
      onPointerDown={(event) => {
        // Keep pointer capture on the icon so a reorder suppresses its click.
        event.stopPropagation()
        startReorder(event)
      }}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return
        setClicks((count) => count + 1)
      }}
    >
      {icon}
    </span>
  )
}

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

export function WorkspaceTabs() {
  const app = useApp()
  const reduceMotion = useReducedMotion()
  const selection = useContext(WorkspaceSelectionContext)
  useSignals()
  const store = app.registry.optional(workspaceTabsService)
  const router = app.registry.optional(routerService)
  const wasm = app.registry.observe(wasmPromiseFacet).value
  const [importExtensions, setImportExtensions] = useState<string[]>([])
  // Keep the tab strip usable while the model import formats load.
  useEffect(() => {
    let current = true
    if (!wasm) setImportExtensions([])
    void wasm
      ?.then((module) => {
        if (current) setImportExtensions(importFileExtensions(module))
      })
      .catch(reportRejection)
    return () => {
      current = false
    }
  }, [wasm])
  const drag = useGesture<TabDrop>(store?.items.value)
  const [preview, show] = useState<TabDrop['offsets']>()
  const stripRef = useRef<HTMLDivElement>(null)
  const activeTab = useRef<HTMLDivElement>(null)
  const active = store?.activeId.value
  useLayoutEffect(() => {
    activeTab.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [active, selection?.workspace?.id])
  const path = router?.location.value.pathname
  if (!store || !showsWorkspaceTabs(path)) return null

  const items = store.items.value
  const showProject =
    new Set(
      items.flatMap((tab) => (tab.scope === 'global' ? [] : [tab.opening]))
    ).size > 1

  return (
    <nav
      aria-label="Workspace tabs"
      className="flex min-w-0 items-center gap-1 [[data-app-logo]+&]:-ml-1.5 [-webkit-app-region:no-drag]"
    >
      <div
        ref={stripRef}
        className="scrollbar-hide flex min-w-0 self-stretch gap-1 overflow-x-auto px-2 pt-1"
      >
        {items.map((tab) => {
          const label = tabLabel(tab, showProject)
          const selected = active === tab.id
          const workspace = selected ? selection?.workspace : undefined
          const titleIsWorkspace =
            workspace && (tab.scope === 'global' || isHomePreview(tab))
          const startReorder = (event: PointerEvent<HTMLElement>) => {
            const strip = stripRef.current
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
          }
          return (
            <div
              key={tab.id}
              ref={selected ? activeTab : undefined}
              style={{
                transform: 'translateX(' + (preview?.get(tab.id) ?? 0) + 'px)',
                transition:
                  preview && !reduceMotion
                    ? 'transform 140ms ease-out'
                    : 'none',
              }}
              className={`flex shrink-0 items-center pr-1 ${workspace ? 'max-w-80' : 'max-w-48'} ${selected ? styles.activeTab + ' rounded-t-lg pb-1 text-default' : 'h-7 rounded-md text-2 hover:bg-3/50 hover:text-default'}`}
            >
              <WorkspaceTabLink
                tab={tab}
                aria-label={label}
                aria-keyshortcuts="Alt+Shift+ArrowLeft Alt+Shift+ArrowRight"
                draggable={false}
                onPointerDown={startReorder}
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
                className={`flex touch-pan-y select-none h-full min-w-0 items-center gap-1.5 rounded pl-2 text-sm font-medium !text-inherit no-underline focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-primary ${titleIsWorkspace ? 'shrink-0' : 'pr-2'}`}
              >
                <TabIcon
                  name={tabIcon(tab, importExtensions)}
                  selected={selected}
                  startReorder={startReorder}
                />
                {!titleIsWorkspace && <span className="truncate">{label}</span>}
              </WorkspaceTabLink>
              {selection && workspace && (
                <SearchablePicker
                  label="Workspace"
                  buttonLabel="Show workspaces"
                  placement="inline"
                  value={workspace.id}
                  options={selection.options}
                  onLabelPointerDown={startReorder}
                  onChange={(id) =>
                    void Promise.resolve(selection.select(id)).catch(
                      reportRejection
                    )
                  }
                />
              )}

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
