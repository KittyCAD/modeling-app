import { useEffect, useState } from 'react'
import { ActionButton } from '@src/components/ActionButton'
import Tooltip from '@src/components/Tooltip'
import { reportRejection, trap } from '@src/lib/trap'
import type { Registry } from 'plankton'
import type { ProjectLibrary } from '@src/lib/projectLibraries'
import {
  getProjectLibraryOperation,
  projectLibraryRealizationsService,
  projectLibraryTypesFacet,
} from '@src/registry/contracts/projectLibraries'

export async function refreshProjectLibraries(
  registry: Registry,
  libraries: readonly ProjectLibrary[]
) {
  const types = registry.observe(projectLibraryTypesFacet).value
  const realizations = registry.optional(projectLibraryRealizationsService)
  await Promise.all(
    libraries.map(async (library) => {
      const operation = getProjectLibraryOperation(
        types.get(library.type),
        library,
        'refresh'
      )
      if (operation) trap(await operation.run({ library }))
      else realizations?.invalidate({ libraryId: library.id })
    })
  )
}

export function RefreshProjectsButton({
  onRefresh,
  refreshing,
  className,
}: {
  onRefresh: () => void | Promise<void>
  refreshing: boolean
  className?: string
}) {
  const [refreshCoolingDown, setRefreshCoolingDown] = useState(false)
  useEffect(() => {
    if (!refreshCoolingDown) return
    // zds-performance-exception: external-protocol -- Rate-limit repeated refresh requests. The first one starts immediately.
    const timeout = setTimeout(() => setRefreshCoolingDown(false), 5_000)
    return () => clearTimeout(timeout)
  }, [refreshCoolingDown])
  const [pending, setPending] = useState(false)
  const isRefreshing = refreshing || pending
  async function refresh() {
    const work = onRefresh()
    if (!work) return
    setPending(true)
    try {
      await work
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
      className={className}
      iconStart={{
        icon: 'arrowRotateRight',
        className: 'overflow-hidden',
        // zds-performance-exception: activity-indicator -- Show progress only while a library refresh is pending.
        iconClassName: isRefreshing ? 'animate-spin' : '',
      }}
    >
      <Tooltip position="bottom-right">Refresh projects</Tooltip>
    </ActionButton>
  )
}
