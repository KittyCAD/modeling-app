import { useEffect, useState } from 'react'
import { ActionButton } from '@src/components/ActionButton'
import Tooltip from '@src/components/Tooltip'
import { reportRejection } from '@src/lib/trap'
export { refreshProjectLibraries } from '@src/lib/homeProjects/libraries'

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
        iconClassName: isRefreshing ? 'app-motion:animate-spin' : '',
      }}
    >
      <Tooltip position="bottom-right">Refresh projects</Tooltip>
    </ActionButton>
  )
}
