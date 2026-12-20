import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon, type CustomIconName } from '@src/components/CustomIcon'
import type { SetupGuide } from '@src/lib/apiAccount/Integrations'
import { useApp } from '@src/lib/boot'
import { WorkspaceIntro } from '@src/lib/home/WorkspaceIntro'
import { PATHS } from '@src/lib/routePaths'
import { reportRejection } from '@src/lib/trap'
import { shortcutTarget } from '@src/lib/apiAccount/placement'
import { createArrangement } from '@src/lib/workspaces/layout'
import { matchesWorkspace } from '@src/lib/workspaces/matching'
import { area, homeTools } from '@src/lib/workspaces/presets'
import {
  type GlobalAreaProps,
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { workspaceTabHistory } from '@src/lib/workspaces/tabs'
import { routerService } from '@src/registry/contracts/router'
import { areaNotice } from '@src/lib/workspaces/areaNotice'
import styles from './Interface.module.css'

interface Shortcut {
  label: string
  icon: CustomIconName
  areaId: string
  guide?: SetupGuide
  action?: 'new-token'
}

const shortcuts: Shortcut[] = [
  { label: 'Explore APIs', icon: 'layout', areaId: 'api.playground' },
  {
    label: 'Create an API Token',
    icon: 'plus',
    areaId: 'api.tokens',
    action: 'new-token',
  },
  { label: 'Manage API Tokens', icon: 'lockClosed', areaId: 'api.tokens' },
  { label: 'API Activity', icon: 'logs', areaId: 'api.usage' },
  { label: 'Analytics', icon: 'scales', areaId: 'api.analytics' },
  {
    label: 'AI Assistant (MCP)',
    icon: 'sparkles',
    areaId: 'api.integrations',
    guide: 'mcp',
  },
  {
    label: 'Terminal (CLI)',
    icon: 'command',
    areaId: 'api.integrations',
    guide: 'cli',
  },
  {
    label: 'Editor Setup (LSP)',
    icon: 'code',
    areaId: 'api.integrations',
    guide: 'lsp',
  },
]

export function Interface({ placement }: GlobalAreaProps) {
  useSignals()
  const { registry } = useApp()
  const tabs = registry.optional(workspaceTabsService)
  const router = registry.optional(routerService)
  const workspace = registry
    .get(workspaceDefinitionsFacet)
    .find(
      (candidate) =>
        candidate.workspace.id === 'api' &&
        matchesWorkspace(candidate, { tab: { scope: 'global' } })
    )?.workspace
  const types = registry.get(workspaceAreasFacet)
  const available = shortcuts.filter(({ areaId }) =>
    types.some((type) => type.scope === 'global' && type.id === areaId)
  )

  async function open(shortcut?: Shortcut) {
    if (!workspace || !tabs || !router) return
    const existing = tabs.items.peek().find((tab) => {
      if (tab.scope !== 'global') return false
      const [path, query] = tab.href.split('?')
      return (
        path === PATHS.HOME &&
        new URLSearchParams(query).get('workspace') === workspace.id
      )
    })
    const tabId = existing?.id ?? 'home:' + crypto.randomUUID()
    const params = new URLSearchParams(existing?.href.split('?')[1])
    params.set('workspace', workspace.id)
    params.delete('action')
    if (!shortcut) {
      await router.navigate(
        { pathname: PATHS.HOME, search: params.toString() },
        { state: workspaceTabHistory(tabId) }
      )
      return
    }
    const { areaId, guide, action } = shortcut
    const arrangement = tabs.arrangement(tabId, workspace.id, () =>
      createArrangement(workspace, undefined, undefined, () =>
        registry.get(workspaceAreasFacet)
      )
    )
    const root = arrangement.get()
    let target = shortcutTarget(root, areaId)
    if (!target) {
      target = area(crypto.randomUUID(), 'global', areaId)
      arrangement.set({
        kind: 'split',
        id: crypto.randomUUID(),
        direction: 'horizontal',
        sizes: [65, 35],
        children: [root, target],
      })
    }
    arrangement.revealPlacement(target.id)
    if (guide) params.set('guide', guide)
    if (action) params.set('action', action)
    await router.navigate(
      { pathname: PATHS.HOME, search: params.toString() },
      {
        state: { ...workspaceTabHistory(tabId), revealArea: { areaId } },
      }
    )
  }

  if (!workspace || !tabs || !router || !available.length)
    return <p className={areaNotice.info}>Interface tools are unavailable.</p>

  const onHome =
    placement &&
    homeTools(placement.arrangement.get()).some(
      (item) => item.id === placement.id
    )
  const create = available.find((shortcut) => shortcut.action === 'new-token')
  if (onHome && create) {
    return (
      <div className={styles.area}>
        <WorkspaceIntro heading="Automate CAD with Zoo’s APIs, MCP, and CLI.">
          <ActionButton
            Element="button"
            type="button"
            variant="primary"
            onClick={() => void open(create).catch(reportRejection)}
          >
            <CustomIcon name={create.icon} aria-hidden />
            {create.label}
          </ActionButton>
          <ActionButton
            Element="button"
            type="button"
            variant="secondary"
            onClick={() => void open().catch(reportRejection)}
          >
            <CustomIcon name="arrowRight" aria-hidden />
            Interface Workspace
          </ActionButton>
        </WorkspaceIntro>
      </div>
    )
  }

  return (
    <div className={styles.area}>
      <div className={styles.shortcuts}>
        {available.map((shortcut) => (
          <button
            key={shortcut.label}
            type="button"
            onClick={() => void open(shortcut).catch(reportRejection)}
          >
            <CustomIcon
              name={shortcut.icon}
              className="h-5 w-5 shrink-0"
              aria-hidden
            />
            {shortcut.label}
          </button>
        ))}
      </div>
    </div>
  )
}
