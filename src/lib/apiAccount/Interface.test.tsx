import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { provide, Registry } from 'plankton'
import account from '@src/lib/account/registry'
import api from '@src/lib/apiAccount/registry'
import workspaces from '@src/lib/workspaces/registry'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import { routerService } from '@src/lib/navigation/registry/contract'
import { createNavigationService } from '@src/lib/navigation/registry/service'

vi.mock('@src/lib/boot', () => ({ useApp: vi.fn() }))
vi.mock('@src/lib/wasm_lib_wrapper', () => ({}))
let registry: Registry
afterEach(async () => {
  cleanup()
  await registry.dispose()
})

it.each([
  ['Explore APIs', 'api', 'api.playground'],
  ['Create an API Token', 'api&action=new-token', 'api.tokens'],
  ['Manage API Tokens', 'api', 'api.tokens'],
  ['API Activity', 'api', 'api.usage'],
  ['AI Assistant (MCP)', 'api&guide=mcp', 'api.integrations'],
  ['Terminal (CLI)', 'api&guide=cli', 'api.integrations'],
  ['Editor Setup (LSP)', 'api&guide=lsp', 'api.integrations'],
  ['Account Settings', 'account', 'account.profile'],
  ['Billing', 'account', 'account.billing'],
])(
  'opens the requested pane for %s inside Studio',
  async (name, query, areaId) => {
    registry = new Registry()
    const routes = createNavigationService()
    const navigate = vi.fn()
    routes.connect(navigate)
    await registry.configure([
      workspaces,
      api,
      account,
      provide(routerService, routes),
    ])
    const area = registry
      .get(workspaceAreasFacet)
      .find((area) => area.id === 'interface')
    if (area?.scope !== 'global') throw new Error('Missing Interface')
    render(<area.Component />)
    fireEvent.click(await screen.findByRole('button', { name }))
    const href = '/home?workspace=' + query
    expect(navigate).toHaveBeenLastCalledWith(href, {
      state: {
        workspaceTabId: expect.stringMatching(/^home:/),
        revealArea: { href, areaId, requestId: expect.any(String) },
      },
    })
  }
)
