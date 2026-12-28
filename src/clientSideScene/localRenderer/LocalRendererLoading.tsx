import type { ReadonlySignal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { Spinner } from '@src/components/Spinner'
import { useLayoutEffect, useState } from 'react'

export interface LocalRendererProgress {
  readonly executing: ReadonlySignal<boolean>
  readonly commands: {
    readonly pendingCommands: Readonly<Record<string, unknown>>
  }
}

// Match the pending command count in the execution status tooltip.
const PENDING_COMMAND_POLL_MS = 100

export function LocalRendererLoading({
  host,
}: {
  host?: LocalRendererProgress
}) {
  useSignals()
  const commands = host?.executing.value ? host.commands : undefined
  const [pendingCommandCount, setPendingCommandCount] = useState(0)

  useLayoutEffect(() => {
    if (!commands) return
    const refresh = () =>
      setPendingCommandCount(Object.keys(commands.pendingCommands).length)
    refresh()
    const id = window.setInterval(refresh, PENDING_COMMAND_POLL_MS)
    return () => window.clearInterval(id)
  }, [commands])

  return (
    <output
      data-testid="local-renderer-loading"
      style={{ bottom: 'calc(1rem + var(--modeling-footer-height, 0px))' }}
      className="pointer-events-none absolute left-1/2 z-40 -translate-x-1/2 rounded-full border border-chalkboard-30/80 bg-chalkboard-10/90 px-4 py-2.5 shadow-md backdrop-blur dark:border-chalkboard-70 dark:bg-chalkboard-90/90"
    >
      <div className="flex items-center gap-2.5 text-[15px] leading-[21px] text-2">
        <Spinner className="h-[21px] w-[21px]" />
        <span>
          {!host
            ? 'Connecting…'
            : commands
              ? `Executing (${pendingCommandCount})`
              : 'Updating model…'}
        </span>
      </div>
    </output>
  )
}
