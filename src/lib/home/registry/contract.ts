import { service } from 'plankton'
import type { createHomeInvitation } from '@src/lib/home/startup'

export const homeInvitation =
  service<Pick<ReturnType<typeof createHomeInvitation>, 'tryHome' | 'prompt'>>(
    'home.invitation'
  )
