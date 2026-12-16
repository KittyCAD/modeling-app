import { signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import {
  render,
  screen,
  within,
  waitFor,
  cleanup,
  act,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, it, expect } from 'vitest'
import { StatusBar } from '@src/components/StatusBar/StatusBar'
import { WorkspaceHost } from '@src/lib/workspaces/WorkspaceHost'
import { createWorkspaceLibrary } from '@src/lib/workspaces/library'
import { createArrangement } from '@src/lib/workspaces/layout'
import { area } from '@src/lib/workspaces/presets'
import { linked } from '@src/lib/workspaces/status'
import type { Companion } from '@src/lib/workspaces/registry/companions'
import type { AreaContribution } from '@src/lib/workspaces/registry/contract'

afterEach(cleanup)
function setup(visible = true) {
  const leaf = area('a', 'global', 'events', true)
  const areas = signal<readonly AreaContribution[]>([
    {
      scope: 'global',
      label: 'Events',
      id: 'events',
      icon: 'logs',
      Component: () => <p>Event history</p>,
    },
  ])
  const count = signal(1)
  const companions = signal<readonly Companion[]>([
    {
      scope: 'global',
      id: 'unread',
      label: 'Unread',
      areaType: 'events',
      launcher: true,
      present: () => ({ label: 'Unread', badge: count.value, icon: 'logs' }),
    },
  ])
  const library = createWorkspaceLibrary(undefined, companions, areas)
  const current = createArrangement(
    {
      id: 'events-test',
      label: 'Events',
      defaultScope: 'global',
      defaultVersion: 1,
      layout: leaf,
      statusBar: {
        start: [linked(leaf, 'unread')],
        end: [{ kind: 'launcher', companionId: 'unread', areaType: 'events' }],
        hidden: [],
      },
    },
    undefined,
    { getItem: () => null, setItem: () => {} }
  )
  function App() {
    useSignals()
    return (
      <>
        <WorkspaceHost
          arrangement={current}
          library={library}
          layout={current.get()}
          update={current.set}
          context={{ scope: 'global', welcome: null, libraries: null }}
          areas={areas.value}
        />
        <StatusBar
          visible={visible}
          workspace={{ library }}
          globalItems={[]}
          localItems={[]}
        />
      </>
    )
  }
  render(<App />)
  return { current, companions, count }
}

it('presents a launcher without expanding the pinned Area, then focuses that Area on reveal', async () => {
  const user = userEvent.setup()
  const { current, companions, count } = setup()
  const original = current.get()
  const bar = within(screen.getByRole('contentinfo'))
  act(() => {
    count.value = 3
  })
  const [pin, launcher] = bar.getAllByRole('button', { name: /Unread 3/ })
  await user.click(launcher)
  expect(
    within(screen.getByRole('dialog')).getByText('Event history')
  ).toBeVisible()
  expect(current.get()).toBe(original)
  await user.keyboard('{Escape}')
  await user.click(pin)
  expect(await screen.findByRole('region', { name: 'Events' })).toBeVisible()
  await waitFor(() =>
    expect(screen.getByRole('region', { name: 'Events' })).toHaveFocus()
  )
  const providers = companions.peek()
  act(() => {
    companions.value = []
  })
  expect(bar.queryByText('Unread')).toBeNull()
  act(() => {
    companions.value = providers
  })
  expect(bar.getAllByText('Unread')).toHaveLength(2)
})

it('keeps auto-hidden controls accessible by keyboard after cancelling a removal', async () => {
  const user = userEvent.setup()
  const { current } = setup(false)
  act(() => current.begin())
  const item = screen.getByRole('button', { name: 'Arrange Unread · Events' })
  item.focus()
  await user.keyboard('{Delete}')
  expect(current.statusBar.value.start).toHaveLength(0)
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(current.statusBar.value.start).toHaveLength(1)
  const bar = within(screen.getByRole('contentinfo'))
  const [pin] = bar.getAllByRole('button', { name: /Unread/ })
  pin.focus()
  await user.keyboard('{Enter}')
  await waitFor(() =>
    expect(screen.getByRole('region', { name: 'Events' })).toHaveFocus()
  )
})

it('opens options without removing the item and lets the user move, remove, and restore it', async () => {
  const user = userEvent.setup()
  const { current } = setup()
  act(() => current.begin())
  const bar = within(screen.getByRole('contentinfo'))
  const click = (name: string) => user.click(bar.getByRole('button', { name }))
  await click('Arrange Unread · Events')
  expect(current.statusBar.value.start).toHaveLength(1)
  await click('Move to right side')
  expect(current.statusBar.value.start).toHaveLength(0)
  expect(current.statusBar.value.end.map((p) => p.kind)).toEqual([
    'launcher',
    'area',
  ])
  await click('Arrange Unread · Events')
  await click('Remove from bar')
  expect(current.statusBar.value.end.map((p) => p.kind)).toEqual(['launcher'])
  await click('Add status item')
  await click('Add Unread · Events to left')
  expect(current.statusBar.value.start[0]?.kind).toBe('area')
})
