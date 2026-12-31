import { signal } from '@preact/signals-core'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { RecentChats } from '@src/lib/zookeeper/components/RecentChats'

const { registry } = vi.hoisted(() => ({
  registry: { optional: vi.fn(), observe: vi.fn() },
}))
vi.mock('@src/lib/boot', () => ({ useApp: () => ({ registry }) }))

it('scopes rows to the open project and follows selection through loading and New chat', () => {
  const project = signal({
    metadata: { title: 'Nissan NV2500' },
    storage: { projectId: 'uuid' },
  })
  const chat = { id: signal<string>(), loadingChat: signal(false) }
  const visit = vi.fn(async () => {})
  const row = {
    id: 'one',
    title: 'Shelves',
    projectName: 'uuid',
    project: { kind: 'cloud', id: 'uuid' },
    updated: 0,
  }
  const opening = signal<{ project: typeof project } | undefined>({ project })
  registry.optional.mockReturnValue(
    signal({
      opening,
      directory: { existing: () => chat },
      recent: {
        rows: signal([
          row,
          {
            ...row,
            id: 'two',
            title: 'Wheels',
            projectName: 'other',
            project: { kind: 'cloud', id: 'other' },
          },
        ]),
      },
      catalog: { entries: signal(new Map()) },
      problem: signal(''),
      visit,
    })
  )
  registry.observe.mockReturnValue(
    signal([{ remoteProjectId: 'uuid', title: 'Nissan NV2500' }])
  )
  const { container } = render(<RecentChats />)
  expect(container.querySelector('details')).toBeNull()
  expect(
    screen.getByPlaceholderText('Search chats in Nissan NV2500')
  ).toBeTruthy()
  expect(screen.queryByText('Wheels')).toBeNull()
  const button = screen.getByRole('button', { name: 'Shelves' })
  fireEvent.click(button)
  expect(visit).toHaveBeenCalledWith(expect.objectContaining({ id: 'one' }))
  act(() => {
    chat.id.value = 'one'
    chat.loadingChat.value = true
  })
  expect(button.getAttribute('aria-current')).toBe('true')
  expect(screen.getByText('Loading…')).toBeTruthy()
  act(() => {
    chat.loadingChat.value = false
    chat.id.value = undefined
  })
  expect(button.hasAttribute('aria-current')).toBe(false)
  act(() => {
    opening.value = undefined
  })
  expect(screen.getByText('Nissan NV2500')).toBeTruthy()
  expect(screen.getByText('Wheels')).toBeTruthy()
  expect(screen.queryByText('uuid')).toBeNull()
})
