import styles from './AreaHeader.module.css'
import './WorkspaceTabs.module.css'
import { useGesture } from '@src/lib/dragging/useGesture'
import { observeResize } from '@src/lib/observeResize'
import { tabCandidates, type TabDrop } from '@src/lib/workspaces/tabDrag'
import {
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
} from 'react'
import { WorkspaceSelectionContext } from '@src/lib/workspaces/WorkspacePicker'
import { SearchablePicker } from '@src/lib/searchablePicker/SearchablePicker'
import { useReducedMotion } from '@src/lib/settings/ReduceMotionContext'
import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import { HeaderTooltip } from '@src/lib/appHeader/HeaderTooltip'
import { AQUARIUM_VERSION } from '@src/lib/constants'
import { Link } from '@src/lib/navigation/NavigationView'
import { reportRejection } from '@src/lib/trap'
import { supportsScope } from '@src/lib/workspaces/matching'
import { switchWorkspace } from '@src/lib/workspaces/workspaceSwitch'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import {
  isHomePreview,
  isIndependentProjectTab,
  selectedProject,
  type WorkspaceTab,
} from '@src/lib/workspaces/tabs'
import { cloudProjectId } from '@src/lib/projectSession/next/types'
import { projectLabels } from '@src/lib/projectDisplayName'
import { useApp } from '@src/lib/boot'

function tabLabel(tab: WorkspaceTab) {
  if (isHomePreview(tab)) return 'Home'
  if (tab.scope === 'global') return tab.label
  const { metadata } = tab.opening.project.value
  if (isIndependentProjectTab(tab.id) && tab.file)
    return metadata.title + ' / ' + tab.file
  return metadata.title
}

export function WorkspaceTabs() {
  const app = useApp()
  const reduceMotion = useReducedMotion()
  const selection = useContext(WorkspaceSelectionContext)
  useSignals()
  const store = app.registry.optional(workspaceTabsService)
  const drag = useGesture<TabDrop>(store?.items.value)
  const [preview, show] = useState<TabDrop['offsets']>()
  const stripRef = useRef<HTMLDivElement>(null)
  const activeTab = useRef<HTMLDivElement>(null)
  const active = store?.activeId.value
  const activeTitle = store && selectedProject(store)?.metadata.title
  const reveal = () => {
    const strip = stripRef.current
    const tab = activeTab.current
    if (!strip || !tab) return
    const left =
      tab.getBoundingClientRect().left - strip.getBoundingClientRect().left
    strip.scrollTo(
      strip.scrollLeft +
        Math.min(left, Math.max(0, left + tab.offsetWidth - strip.clientWidth)),
      0
    )
  }
  useLayoutEffect(() => {
    reveal()
    const strip = stripRef.current
    if (strip) return observeResize([strip], reveal)
  }, [active, activeTitle, selection?.workspace?.id, store?.visible.value])
  if (!store?.visible.value) return null

  const items = store.items.value
  const labels = projectLabels(
    items.map((tab) => ({
      label: tabLabel(tab),
      cloudId:
        tab.scope !== 'global' && !isHomePreview(tab)
          ? cloudProjectId(tab.opening.project.value)
          : undefined,
    }))
  )
  return (
    <nav
      aria-label="Workspace tabs"
      className="flex min-w-0 items-center gap-1 [[data-app-logo]+&]:-ml-1.5 [-webkit-app-region:no-drag]"
    >
      <div
        ref={stripRef}
        className="flex min-w-0 self-stretch gap-1 overflow-x-auto px-2 pt-1"
      >
        {items.map((tab, index) => {
          const title = labels[index]
          const selected = active === tab.id
          const workspace = selected ? selection?.workspace : undefined
          const titleIsWorkspace =
            workspace && (tab.scope === 'global' || isHomePreview(tab))
          const projectTab = tab.scope !== 'global' && !isHomePreview(tab)
          const version = projectTab
            ? tab.opening.project.value.version
            : undefined
          const label = version ? `@${version.label} ${title}` : title
          const iconClass =
            version?.versionId === AQUARIUM_VERSION
              ? 'size-[18px] status-mint !bg-transparent'
              : selected
                ? 'size-4 text-primary'
                : 'size-4 text-2'
          const showProjectMenu = (left: number, top: number) => {
            const request = { tabId: tab.id, left, top }
            store.setProjectMenu(request)
            if (!selected) {
              void store.selectTab(tab).catch((error) => {
                if (store.projectMenu.peek()?.tabId === tab.id)
                  store.setProjectMenu()
                reportRejection(error)
              })
            }
          }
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
              onContextMenu={
                projectTab
                  ? (event) => {
                      event.preventDefault()
                      event.stopPropagation()
                      showProjectMenu(event.clientX, event.clientY)
                    }
                  : undefined
              }
              style={{
                transform: 'translateX(' + (preview?.get(tab.id) ?? 0) + 'px)',
                transition:
                  preview && !reduceMotion
                    ? 'transform 140ms ease-out'
                    : 'none',
              }}
              className={`flex shrink-0 items-center pr-1 ${workspace && projectTab ? 'max-w-80' : tab.scope !== 'global' || workspace ? 'max-w-64' : 'max-w-48'} ${selected ? styles.activeTab + ' rounded-t-lg pb-1 text-default' : (preview ? '' : styles.inactiveTab) + ' h-7 rounded-md text-2 hover:bg-3/50 hover:text-default'}`}
            >
              <Link
                onClick={(event) => {
                  // Keep the native link for modified clicks and desktop hash URLs.
                  if (
                    event.defaultPrevented ||
                    event.button !== 0 ||
                    event.metaKey ||
                    event.ctrlKey ||
                    event.shiftKey ||
                    event.altKey
                  )
                    return
                  event.preventDefault()
                  void store.selectTab(tab).catch(reportRejection)
                }}
                aria-label={label}
                aria-keyshortcuts={
                  projectTab
                    ? 'Shift+F10 Alt+Shift+ArrowLeft Alt+Shift+ArrowRight'
                    : 'Alt+Shift+ArrowLeft Alt+Shift+ArrowRight'
                }
                aria-haspopup={projectTab ? 'dialog' : undefined}
                draggable={false}
                onPointerDown={startReorder}
                onKeyDown={(event) => {
                  if (
                    projectTab &&
                    (event.key === 'ContextMenu' ||
                      (event.shiftKey && event.key === 'F10'))
                  ) {
                    event.preventDefault()
                    event.stopPropagation()
                    const rect = event.currentTarget.getBoundingClientRect()
                    showProjectMenu(rect.left, rect.bottom)
                    return
                  }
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
                  const link = event.currentTarget
                  requestAnimationFrame(() => {
                    if (document.activeElement === link) {
                      link.parentElement?.scrollIntoView?.({
                        block: 'nearest',
                        inline: 'nearest',
                      })
                    }
                  })
                }}
                to={tab.href}
                aria-current={selected ? 'page' : undefined}
                title={version ? undefined : label}
                className={`flex touch-pan-y select-none h-full min-w-0 items-center gap-1.5 rounded pl-2 text-sm font-medium !text-inherit no-underline focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-primary ${titleIsWorkspace ? 'shrink-0' : 'pr-2'}`}
              >
                <CustomIcon
                  name={
                    version
                      ? 'floppyDiskArrow'
                      : projectTab
                        ? 'folder'
                        : 'layout'
                  }
                  aria-hidden
                  className={`shrink-0 ${iconClass}`}
                />
                {!titleIsWorkspace && (
                  <span
                    data-testid={
                      selected && tab.scope !== 'global'
                        ? 'app-header-project-name'
                        : undefined
                    }
                    className="truncate"
                  >
                    {title}
                  </span>
                )}
                {version && (
                  <HeaderTooltip>{`${title} · @${version.label}`}</HeaderTooltip>
                )}
              </Link>
              {selection && workspace && (
                <SearchablePicker
                  label="Workspace"
                  buttonLabel="Show workspaces"
                  placement="inline"
                  panelClassName="studio-menu-neutral"
                  blurOnSelect
                  value={workspace.id}
                  options={selection.options.filter(
                    (option) =>
                      option.id === workspace.id ||
                      (supportsScope(option, tab.scope) &&
                        (tab.scope !== 'global' || option.id !== 'design'))
                  )}
                  onLabelPointerDown={startReorder}
                  onChange={(id) =>
                    void switchWorkspace(store.selection, id).catch(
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
