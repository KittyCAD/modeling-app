import { deferOperation } from '@src/lib/commands/operation'
import type { Command } from '@src/lib/commandTypes'
import { reportRejection } from '@src/lib/trap'
import { refreshPage } from '@src/lib/utils'
import { GLOBAL_COMMAND_SCOPES } from '@src/registry/contracts/commands'

export function createAuthCommands({ logout }: { logout: () => void }) {
  const authCommands: Command[] = [
    {
      scopes: GLOBAL_COMMAND_SCOPES,
      groupId: 'auth',
      name: 'log-out',
      displayName: 'Log out',
      description: 'Log out of your account.',
      icon: 'arrowShortLeft',
      needsReview: false,
      operation: deferOperation(logout),
    },
    {
      scopes: GLOBAL_COMMAND_SCOPES,
      groupId: 'auth',
      name: 'refresh',
      displayName: 'Reload app',
      description: 'Force the scene, features, and editor to reload.',
      icon: 'arrowRotateFullRight',
      needsReview: false,
      operation: deferOperation(() => {
        refreshPage('Command palette').catch(reportRejection)
      }),
    },
  ]
  return authCommands
}
