import { Dialog } from '@headlessui/react'
import { useSignals } from '@preact/signals-react/runtime'
import { useLayoutEffect, useRef } from 'react'
import { ActionButton } from '@src/components/ActionButton'
import { useApp } from '@src/lib/boot'
import {
  changesProject,
  switchWarnings,
} from '@src/lib/workspaces/projectSwitch'
import {
  beforeProjectSwitchFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { useNavigationBlocker } from '@src/registry/extensions/router/RouterServiceSync'

/** This is the only confirmation point for links, tab closes and browser history. */
export function ProjectSwitchGuard() {
  useSignals()
  const { registry } = useApp()
  const pending = useRef<
    { state: unknown; ready(): boolean; finish(ok: boolean): void } | undefined
  >(undefined)
  const read = () => switchWarnings(registry.get(beforeProjectSwitchFacet))
  const { blocker, location } = useNavigationBlocker(
    ({ currentLocation, nextLocation }) => {
      pending.current?.finish(false)
      pending.current = undefined
      if (!changesProject(currentLocation.pathname, nextLocation.pathname))
        return false
      const warnings = read()
      if (!(warnings instanceof Error) && !warnings.length) return false
      const held = registry
        .optional(workspaceTabsService)
        ?.holdNavigation(nextLocation.state)
      if (held) pending.current = { state: nextLocation.state, ...held }
      return true
    }
  )
  useLayoutEffect(() => {
    if (blocker.state !== 'unblocked' || !pending.current) return
    pending.current.finish(location.state === pending.current.state)
    pending.current = undefined
  }, [blocker.state, location.state])
  useLayoutEffect(() => () => pending.current?.finish(false), [])
  if (blocker.state !== 'blocked') return null
  const warnings = read()
  const stop = () => blocker.reset()
  function proceed() {
    if (blocker.state !== 'blocked') return
    if (pending.current && !pending.current.ready()) return blocker.reset()
    const latest = read()
    if (
      latest instanceof Error ||
      warnings instanceof Error ||
      latest.some((message) => !warnings.includes(message))
    )
      return blocker.reset()
    blocker.proceed()
  }
  return (
    <Dialog open onClose={stop} className="fixed inset-0 z-50">
      <div aria-hidden="true" className="fixed inset-0 bg-black/40" />
      <div className="fixed inset-0 flex items-center justify-center p-4">
        <Dialog.Panel className="flex max-w-md flex-col gap-3 rounded-lg border b-4 bg-default p-4 text-sm text-default shadow-xl">
          <Dialog.Title className="m-0 text-base font-semibold">
            {warnings instanceof Error
              ? 'Cannot switch projects yet'
              : 'Switch projects?'}
          </Dialog.Title>
          <Dialog.Description>
            {warnings instanceof Error ? warnings.message : warnings.join(' ')}
          </Dialog.Description>
          <div className="flex justify-end gap-2">
            <ActionButton
              Element="button"
              type="button"
              variant="secondary"
              autoFocus
              onClick={stop}
            >
              Go back
            </ActionButton>
            {!(warnings instanceof Error) && (
              <ActionButton
                Element="button"
                type="button"
                variant="destructive"
                onClick={proceed}
              >
                Discard and continue
              </ActionButton>
            )}
          </div>
        </Dialog.Panel>
      </div>
    </Dialog>
  )
}
