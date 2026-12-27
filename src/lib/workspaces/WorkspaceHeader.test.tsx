import { render, screen } from '@testing-library/react'
import { contribute, Registry } from 'plankton'
import { createContext, useContext } from 'react'
import { expect, it, vi } from 'vitest'
import {
  appHeaderStartItemsFacet,
  appHeaderEndItemsFacet,
  type HeaderCapability,
} from '@src/lib/appHeader/registry/contract'
import { workspaceShellInputs } from '@src/lib/workspaces/registry/shellInputs'
import { WorkspaceHeader } from '@src/lib/workspaces/WorkspaceHeader'

vi.mock('@src/lib/boot', () => ({ useApp: vi.fn() }))

it('supplies context only to matching contributions in both rows and withdraws it on a scope change', async () => {
  await using registry = new Registry()
  const key = Symbol('selection')
  const Selection = createContext('none')
  await registry.configure([
    contribute(appHeaderStartItemsFacet, () => ({
      id: 'title',
      requires: key,
      Component: () => <span>Title {useContext(Selection)}</span>,
    })),
    contribute(appHeaderEndItemsFacet, () => ({
      id: 'action',
      requires: key,
      workspacePlacement: 'end' as const,
      Component: () => <button>Edit {useContext(Selection)}</button>,
    })),
    contribute(appHeaderStartItemsFacet, () => ({
      id: 'common',
      Component: () => <span>Shared {useContext(Selection)}</span>,
    })),
  ])
  const inputs = workspaceShellInputs(registry)
  const header = (capability?: HeaderCapability) => (
    <WorkspaceHeader inputs={inputs} state={{ scopes: [], capability }} />
  )
  const view = render(
    header({
      key,
      provide: (item) => (
        <Selection.Provider value="Bracket">{item}</Selection.Provider>
      ),
    })
  )
  const shared = screen.getByText('Shared none')
  expect(screen.getByText('Title Bracket')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Edit Bracket' })).toBeVisible()
  view.rerender(header({ key: Symbol('selection'), provide: (item) => item }))
  expect(screen.queryByText(/^Title /)).toBeNull()
  expect(screen.queryByRole('button', { name: /^Edit / })).toBeNull()
  expect(screen.getByText('Shared none')).toBe(shared)
  view.unmount()
})
