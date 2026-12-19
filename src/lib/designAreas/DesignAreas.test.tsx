import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { signal } from '@preact/signals-core'
import {
  workspaceDefinitionsFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { routerService } from '@src/registry/contracts/router'
import { Interface } from '@src/lib/designAreas/DesignAreas'

const tabStore = {
  selection: signal(undefined),
  items: signal([]),
  requestArea: (href: string, areaId: string) => ({
    href,
    areaId,
    requestId: 'request',
  }),
}

const navigate = vi.fn()
const destinations = ['api', 'account'].map((id) => ({
  workspace: { id, defaultScope: 'global' },
}))
vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    registry: {
      get: (facet: unknown) =>
        facet === workspaceDefinitionsFacet ? destinations : [],
      optional: (service: unknown) =>
        service === workspaceTabsService ? tabStore : undefined,
      required: (service: unknown) => {
        if (service === routerService) return { navigate }
        throw new Error('Unexpected service')
      },
    },
  }),
}))
afterEach(() => {
  cleanup()
  navigate.mockReset()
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
])('opens the requested pane for %s inside Studio', (name, query, areaId) => {
  render(<Interface />)
  fireEvent.click(screen.getByRole('button', { name }))
  const href = '/home?workspace=' + query
  expect(navigate).toHaveBeenLastCalledWith(href, {
    state: {
      workspaceTabId: expect.stringMatching(/^home:/),
      revealArea: { href, areaId, requestId: 'request' },
    },
  })
})
