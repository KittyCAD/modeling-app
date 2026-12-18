import toast from 'react-hot-toast'
import { useApp } from '@src/lib/boot'
import { PATHS } from '@src/lib/routePaths'
import { reportRejection } from '@src/lib/trap'
import {
  matchesWorkspace,
  type WorkspaceCandidate,
} from '@src/lib/workspaces/matching'
import {
  workspaceDefinitionsFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { workspaceTabHistory } from '@src/lib/workspaces/tabs'
import { transitionTab } from '@src/lib/workspaces/tabTransition'
import { routerService } from '@src/registry/contracts/router'

const destinations = {
  Design: ['design'],
  Manufacture: ['manufacture'],
  Extend: ['extend'],
  Interface: ['interface', 'api'],
}

export type Section = keyof typeof destinations

type Target =
  | { action: 'new-job' | 'new-plugin' | 'new-token' }
  | { job: string }
  | { plugin: string }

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
  return (params?: Target) => {
    const workspace = destinationFor(
      section,
      registry.get(workspaceDefinitionsFacet)
    )
    // An unknown workspace would silently fall back to the default workspace.
    if (!workspace) {
      toast.error(`The ${section} workspace isn't available yet.`)
      return
    }
    const search = new URLSearchParams({ workspace, ...params })
    void transitionTab(registry.optional(workspaceTabsService), 'new', () =>
      registry
        .required(routerService)
        .navigate(PATHS.HOME + '?' + search.toString(), {
          state: workspaceTabHistory('home:' + crypto.randomUUID()),
        })
    ).catch(reportRejection)
  }
}
