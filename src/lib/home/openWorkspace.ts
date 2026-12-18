import toast from 'react-hot-toast'
import { useApp } from '@src/lib/boot'
import { reportRejection } from '@src/lib/trap'
import {
  matchesWorkspace,
  type WorkspaceCandidate,
} from '@src/lib/workspaces/matching'
import {
  workspaceDefinitionsFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { openHomeTab } from '@src/lib/workspaces/tabTransition'
import type { SetupGuide } from '@src/lib/apiAccount/Integrations'
import { routerService } from '@src/registry/contracts/router'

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

type Target =
  | InterfaceTarget
  | {
      area?: never
      action?: 'new-job' | 'new-plugin'
      job?: string
      plugin?: string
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

export function useOpenWorkspace(section: Section) {
  const { registry } = useApp()
  return ({ area, ...params }: Target = {}) => {
    const workspace = destinationFor(
      section,
      registry.get(workspaceDefinitionsFacet)
    )
    // An unknown workspace would silently fall back to the default workspace.
    if (!workspace) {
      toast.error(`The ${section} workspace isn't available yet.`)
      return
    }
    void openHomeTab(
      registry.optional(workspaceTabsService),
      registry.required(routerService).navigate,
      workspace,
      area,
      params
    ).catch(reportRejection)
  }
}
