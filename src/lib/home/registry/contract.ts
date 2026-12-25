import type { ReadonlySignal } from '@preact/signals-core'
import type { ActiveWorkspace } from '@src/lib/workspaces/tabs'
import { service } from 'plankton'

export const homeInvitation = service<{
  tryHome: (selection: ActiveWorkspace) => void | Promise<void>
  prompt: ReadonlySignal<
    { dismiss: () => void; makeDefault: () => void } | undefined
  >
}>('home.invitation')
