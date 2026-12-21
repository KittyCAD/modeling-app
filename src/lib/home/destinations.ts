import type { CustomIconName } from '@src/components/CustomIcon'
import type { SetupGuide } from '@src/lib/apiAccount/Integrations'
import {
  matchesWorkspace,
  type WorkspaceCandidate,
} from '@src/lib/workspaces/matching'
const destinations = {
  Design: ['design'],
  Manufacture: ['manufacture'],
  Extend: ['extend'],
  Interface: ['interface', 'api'],
  Account: ['account'],
}

export type Section = keyof typeof destinations

export type InterfaceTarget = {
  area:
    | 'api.playground'
    | 'api.tokens'
    | 'api.usage'
    | 'api.integrations'
    | 'account.profile'
    | 'account.billing'
  action?: 'new-token'
  guide?: SetupGuide
}

export function destinationFor(
  section: Section,
  candidates: readonly WorkspaceCandidate[]
) {
  return destinations[section].find((id) =>
    candidates.some(
      (candidate) =>
        candidate.workspace.id === id &&
        matchesWorkspace(candidate, { tab: { scope: 'global' } })
    )
  )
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

export function shortcutSection(target: InterfaceTarget) {
  return target.area.startsWith('account.') ? 'Account' : 'Interface'
}
