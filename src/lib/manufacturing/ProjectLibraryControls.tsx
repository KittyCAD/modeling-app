import { Popover, Portal } from '@headlessui/react'
import { useEffect, useId, useState } from 'react'
import type { Registry } from 'plankton'
import { ActionButton } from '@src/components/ActionButton'
import { getActionButtonClasses } from '@src/components/actionButtonStyles'
import { CustomIcon } from '@src/components/CustomIcon'
import Tooltip from '@src/components/Tooltip'
import { useApp } from '@src/lib/boot'
import {
  type ProjectLibrary,
  projectLibrariesFromSettings,
} from '@src/lib/projectLibraries'
import { PATHS } from '@src/lib/routePaths'
import { reportRejection } from '@src/lib/trap'
import { visibleLibraries } from '@src/lib/homeProjects/libraries'
import { workspaceTabHistory } from '@src/lib/workspaces/tabs'
import {
  homeProjectEntriesFacet,
  homeProjectLoadingLibraryIdsFacet,
  homeProjectSettledLibraryIdsFacet,
} from '@src/registry/contracts/homeProjects'
import { projectLibraryTypesFacet } from '@src/registry/contracts/projectLibraries'
import { routerService } from '@src/registry/contracts/router'
import { settingsService } from '@src/registry/contracts/settings'
import { projectOperationsService } from '@src/registry/contracts/fileOperations'

export function useManufacturingProjectLibraries() {
  const { registry } = useApp()
  const librarySettings =
    registry.optional(settingsService)?.current.value.app.libraries
      ?.currentSignal.value ?? []
  const types = registry.observe(projectLibraryTypesFacet).value
  const libraries = visibleLibraries(
    projectLibrariesFromSettings(librarySettings, types),
    types
  )
  const ids = new Set(libraries.map(({ id }) => id))
  const projects = registry
    .observe(homeProjectEntriesFacet)
    .value.filter((entry) => entry.libraryIds?.some((id) => ids.has(id)))
  const settledIds = registry.observe(homeProjectSettledLibraryIdsFacet).value
  const loading =
    registry
      .observe(homeProjectLoadingLibraryIdsFacet)
      .value.some((id) => ids.has(id)) ||
    (registry.optional(projectOperationsService)?.pending.value ?? 0) > 0 ||
    libraries.some(({ id }) => !settledIds.includes(id))
  return { libraries, ids, projects, loading }
}

export function openLibraries(
  registry: Registry,
  id?: string,
  focusProjectId?: string
) {
  const href = id ? PATHS.LIBRARY + '/' + encodeURIComponent(id) : PATHS.HOME
  void Promise.resolve(
    registry.required(routerService).navigate(href + '?workspace=home', {
      state: {
        ...workspaceTabHistory('home:' + crypto.randomUUID()),
        focusProjectId,
      },
    })
  ).catch(reportRejection)
}

export function LibraryFilter({
  libraries,
  selected,
  onToggle,
}: {
  libraries: readonly ProjectLibrary[]
  selected: ReadonlySet<string>
  onToggle: (id: string) => void
}) {
  const { registry } = useApp()
  const anchorName = `--library-filter-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const filtered = selected.size < libraries.length
  return (
    <Popover className="flex">
      <Popover.Button
        type="button"
        className={getActionButtonClasses({
          variant: 'secondary',
          size: 'sm',
          iconOnly: true,
          className: 'relative ui-open:!bg-3',
        })}
        aria-label="Filter libraries"
        title={
          filtered
            ? `${selected.size} of ${libraries.length} libraries selected`
            : 'Filter libraries'
        }
        style={{ anchorName }}
      >
        <CustomIcon name="three-dots" aria-hidden="true" />
        {filtered && (
          <span
            aria-hidden="true"
            className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-primary"
          />
        )}
      </Popover.Button>
      <Portal>
        <Popover.Panel
          focus
          role="group"
          aria-label="Project libraries"
          className="fixed z-50 flex max-h-[min(20rem,45vh)] w-60 max-w-[calc(100vw-1rem)] flex-col rounded-lg border b-4 bg-default p-1 text-xs text-default shadow-lg"
          style={{
            positionAnchor: anchorName,
            right: 'clamp(0.5rem, anchor(right), 100vw - 15.5rem)',
            top: 'anchor(bottom)',
            marginTop: 4,
            positionTryFallbacks: 'flip-block',
          }}
        >
          {libraries.length > 0 && (
            <div className="min-h-0 overflow-y-auto">
              {libraries.map((library) => (
                <label
                  key={library.id}
                  className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 hover:bg-3 focus-within:bg-3"
                >
                  <input
                    type="checkbox"
                    checked={selected.has(library.id)}
                    onChange={() => onToggle(library.id)}
                    className="m-0 h-3.5 w-3.5 shrink-0 cursor-pointer accent-primary"
                  />
                  <span className="min-w-0 break-words">
                    {library.commandLabel ?? library.title}
                  </span>
                </label>
              ))}
            </div>
          )}
          <div className="shrink-0 border-t b-4 pt-1 mt-1 only:m-0 only:border-0 only:p-0">
            <Popover.Button
              type="button"
              className="menuButton m-0 w-full px-2 py-1.5 hover:!bg-3 focus-visible:!bg-3"
              onClick={() => openLibraries(registry)}
            >
              Manage Libraries...
            </Popover.Button>
          </div>
        </Popover.Panel>
      </Portal>
    </Popover>
  )
}

export function RefreshProjectsButton({
  onRefresh,
  refreshing,
}: {
  onRefresh: () => Promise<void>
  refreshing: boolean
}) {
  const [refreshCoolingDown, setRefreshCoolingDown] = useState(false)
  useEffect(() => {
    if (!refreshCoolingDown) return
    const timeout = setTimeout(() => setRefreshCoolingDown(false), 5_000)
    return () => clearTimeout(timeout)
  }, [refreshCoolingDown])
  const [pending, setPending] = useState(false)
  const isRefreshing = refreshing || pending
  async function refresh() {
    setPending(true)
    try {
      await onRefresh()
    } finally {
      setPending(false)
    }
  }
  return (
    <ActionButton
      variant="secondary"
      size="sm"
      iconOnly
      Element="button"
      type="button"
      onClick={() => {
        setRefreshCoolingDown(true)
        void refresh().catch(reportRejection)
      }}
      disabled={isRefreshing || refreshCoolingDown}
      aria-label="Refresh projects"
      aria-busy={isRefreshing}
      iconStart={{
        icon: 'arrowRotateRight',
        className: 'overflow-hidden',
        iconClassName: isRefreshing ? 'motion-safe:animate-spin' : '',
      }}
    >
      <Tooltip position="bottom-right">Refresh projects</Tooltip>
    </ActionButton>
  )
}
