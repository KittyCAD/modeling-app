import type { CustomIconName } from '@src/components/CustomIcon'
import type { SetupGuide } from '@src/lib/apiAccount/Integrations'
import {
  matchesWorkspace,
  type WorkspaceCandidate,
} from '@src/lib/workspaces/matching'
import type { AreaContribution } from '@src/lib/workspaces/registry/contract'

type InterfaceTarget =
  | { area: 'api.tokens'; action?: 'new-token' }
  | { area: 'api.integrations'; guide: SetupGuide }
  | {
      area:
        | 'api.playground'
        | 'api.usage'
        | 'api.analytics'
        | 'account.profile'
        | 'account.billing'
    }

export function destinationFor(
  { area }: InterfaceTarget,
  candidates: readonly WorkspaceCandidate[],
  types: readonly AreaContribution[]
) {
  if (!types.some((type) => type.scope === 'global' && type.id === area)) return
  const ids = area.startsWith('account.') ? ['account'] : ['interface', 'api']
  return ids.find((id) =>
    candidates.some(
      (candidate) =>
        candidate.workspace.id === id &&
        matchesWorkspace(candidate, { tab: { scope: 'global' } })
    )
  )
}

export type InterfaceTool = {
  target: InterfaceTarget
  label: string
  icon: CustomIconName
  open: () => Promise<void>
}

interface Shortcut {
  label: string
  icon: CustomIconName
  command: string
  target: InterfaceTarget
}

export const interfaceShortcuts: readonly Shortcut[] = [
  {
    label: 'Explore APIs',
    icon: 'layout',
    command: 'Open Interface API reference',
    target: { area: 'api.playground' },
  },
  {
    label: 'Create an API Token',
    icon: 'plus',
    command: 'Create an API token',
    target: { area: 'api.tokens', action: 'new-token' },
  },
  {
    label: 'Manage API Tokens',
    icon: 'lockClosed',
    command: 'Manage API tokens',
    target: { area: 'api.tokens' },
  },
  {
    label: 'AI Assistant (MCP)',
    icon: 'sparkles',
    command: 'Connect an AI assistant with MCP',
    target: { area: 'api.integrations', guide: 'mcp' },
  },
  {
    label: 'Terminal (CLI)',
    icon: 'command',
    command: 'Use Zoo from the terminal with the CLI',
    target: { area: 'api.integrations', guide: 'cli' },
  },
  {
    label: 'Editor Setup (LSP)',
    icon: 'code',
    command: 'Set up editor support with the LSP',
    target: { area: 'api.integrations', guide: 'lsp' },
  },
  {
    label: 'API Activity',
    icon: 'logs',
    command: 'View API activity',
    target: { area: 'api.usage' },
  },
  {
    label: 'Analytics',
    icon: 'scales',
    command: 'View API analytics',
    target: { area: 'api.analytics' },
  },
  {
    label: 'Account Settings',
    icon: 'person',
    command: 'Open account settings',
    target: { area: 'account.profile' },
  },
  {
    label: 'Billing',
    icon: 'note',
    command: 'Open billing',
    target: { area: 'account.billing' },
  },
]
