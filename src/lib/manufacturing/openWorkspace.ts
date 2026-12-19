import { useApp } from '@src/lib/boot'
import { hasSubmissionChanges } from '@src/lib/manufacturing/account'
import { confirmDiscard } from '@src/lib/manufacturing/DiscardActions'
import {
  factoryService,
  isManufactureProject,
} from '@src/lib/manufacturing/registry/contract'
import { PATHS } from '@src/lib/routePaths'
import { reportRejection } from '@src/lib/trap'
import { fitsCanvas, openLayout } from '@src/lib/workspaces/automation'
import { changeType, insertArea } from '@src/lib/workspaces/layoutEdits'
import {
  createArrangement,
  emptyId,
  leaves,
  type Arrangement,
  type Workspace,
} from '@src/lib/workspaces/layout'
import { area } from '@src/lib/workspaces/presets'
import {
  type AreaContribution,
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { dockArea } from '@src/lib/workspaces/registry/visibility'
import { showTabArea } from '@src/lib/workspaces/tabArea'
import { workspaceTabHistory } from '@src/lib/workspaces/tabs'
import { routerService } from '@src/registry/contracts/router'

type Destination = { job: string } | { action: 'new-job' }

const temporaryJobPane = 'manufacture.temporary-job'

function replaceTemporaryDetails(arrangement: Arrangement) {
  const root = arrangement.get()
  if (
    arrangement.definition.layout.id !== temporaryJobPane ||
    root.id !== temporaryJobPane ||
    root.kind !== 'area' ||
    root.areaId !== 'factory.job-list'
  )
    return false
  arrangement.set(area(root.id, 'global', 'factory.jobs'))
  return true
}

export function revealRevisionForm(arrangement?: Arrangement) {
  if (!arrangement || replaceTemporaryDetails(arrangement)) return
  const form = leaves(arrangement.definition.layout).find(
    (pane) => pane.areaId === 'factory.jobs' || pane.areaId === 'factory.part'
  )
  if (!form) return
  const forms = leaves(arrangement.get()).filter(
    (pane) => pane.areaId === form.areaId
  )
  if (forms.some((pane) => !pane.collapsed)) return
  if (forms.length) arrangement.revealPlacement(forms[0].id)
  else showTabArea(arrangement, { ...form, id: crypto.randomUUID() })
}

function temporaryJobTab(workspace: Workspace) {
  // No split fits. Keep this tab's details view out of the saved layout.
  return createArrangement(
    {
      ...workspace,
      layout: area(temporaryJobPane, 'global', 'factory.job-list'),
    },
    undefined,
    {
      getItem: () => null,
      setItem: () => {},
    }
  )
}

// Only a Home job link needs a list restored in a fresh Manufacture tab.
// The normal reveal request handles an existing pane, including a collapsed one.
function jobArrangement(
  workspace: Workspace,
  areas: () => readonly AreaContribution[],
  areaId: 'factory.jobs' | 'factory.job-list'
) {
  const saved = createArrangement(workspace, undefined, undefined, areas)
  if (areaId === 'factory.jobs') return saved
  const root = saved.get()
  // A saved list-only layout needs room for the tab's revision form, too.
  if (root.kind === 'area' && root.areaId === areaId) {
    const docked = dockArea(root, { id: 'factory.jobs', scope: 'global' })
    return fitsCanvas(root, docked) ? saved : temporaryJobTab(workspace)
  }
  const panes = leaves(root)
  const list = areas().find(
    (item) => item.id === areaId && item.scope === 'global'
  )
  if (!list || panes.some((pane) => pane.areaId === list.id)) return saved

  const details = area(crypto.randomUUID(), 'global', list.id)
  const slot = leaves(workspace.layout).find((pane) => pane.areaId === list.id)
  const cleared = panes.find(
    (pane) => pane.id === slot?.id && pane.areaId === emptyId
  )
  if (cleared) {
    const refilled = changeType(root, cleared.id, {
      scope: 'global',
      areaId: list.id,
    })
    if (fitsCanvas(root, refilled)) {
      saved.set(refilled)
      return saved
    }
  }
  const form = panes.find((pane) => pane.areaId === 'factory.jobs')
  const above = form && insertArea(root, form.id, details, 'above')
  const next = above && fitsCanvas(root, above) ? above : openLayout(root, list)
  if (!(next instanceof Error)) {
    saved.set(next)
    return saved
  }

  return temporaryJobTab(workspace)
}

export function useOpenManufacture() {
  const { registry } = useApp()
  async function open(destination?: Destination) {
    const tabs = registry.required(workspaceTabsService)
    const tab = tabs.selection.peek()
    const start = destination && 'action' in destination
    if (start) {
      const state = registry.required(factoryService)
      const value = state.peek()
      if ('account' in value) {
        const { account } = value
        const draft = account.draft.peek()
        if (!account.canReplace(draft)) return
        if (hasSubmissionChanges(draft)) {
          const active = tabs.items
            .peek()
            .find((item) => item.id === tab?.tabId)
          const accepted = await confirmDiscard({
            source: (draft.parts?.[0] ?? draft.candidate)?.source,
            project:
              active && active.scope !== 'global'
                ? active.opening.project.peek().metadata.title
                : undefined,
          })
          if (
            !accepted ||
            state.peek() !== value ||
            registry.optional(workspaceTabsService) !== tabs ||
            tabs.selection.peek() !== tab ||
            !account.canReplace(draft)
          )
            return
        }
        account.draft.value = {}
      }
      if (tab && tab.workspace.defaultScope !== 'global') {
        // A PDF or notes file can enter Manufacture without offering it as the default editor.
        const target =
          tab.options.find(({ id }) => isManufactureProject(id))?.id ??
          'manufacture-file'
        await tab.select(target, 'factory.part')
        return
      }
    }

    // The arrow opens its own tab. The + button reuses the active quote tab if possible.
    const search = new URLSearchParams({
      workspace: 'manufacture',
      ...destination,
    })
    const href = PATHS.HOME + '?' + search.toString()
    const existing =
      start &&
      tabs.items
        .peek()
        .find(
          (item) =>
            item.scope === 'global' &&
            new URLSearchParams(item.href.split('?')[1]).get('workspace') ===
              'manufacture'
        )
    const id =
      start && tab?.workspace.id === 'manufacture'
        ? tab.tabId
        : existing
          ? existing.id
          : 'home:' + crypto.randomUUID()
    const areaId = destination && (start ? 'factory.jobs' : 'factory.job-list')
    if (areaId) {
      const workspace = registry
        .get(workspaceDefinitionsFacet)
        .find((item) => item.workspace.id === 'manufacture')?.workspace
      if (workspace) {
        const arrangement = tabs.arrangement(id, workspace.id, () =>
          jobArrangement(
            workspace,
            () => registry.get(workspaceAreasFacet),
            areaId
          )
        )
        if (start && arrangement) replaceTemporaryDetails(arrangement)
      }
    }
    await registry.required(routerService).navigate(href, {
      state: {
        ...workspaceTabHistory(id),
        ...(areaId && { revealArea: tabs.requestArea(href, areaId) }),
      },
    })
  }
  return (destination?: Destination) =>
    void open(destination).catch(reportRejection)
}
