import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
} from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { HomeProjectPicker } from '@src/lib/zookeeper/components/HomeProjectPicker'
import {
  firstPromptKey,
  useComposerDraft,
} from '@src/lib/zookeeper/components/composerDraft'

const { open, entries } = vi.hoisted(() => ({
  open: vi.fn(),
  entries: [
    {
      id: 'pin',
      title: 'Hinge pin',
      localProjectPath: '/pin',
      readWriteAccess: true,
    },
    {
      id: 'box',
      title: 'Box',
      localProjectPath: '/box',
      readWriteAccess: true,
    },
    {
      id: 'private',
      title: 'View only',
      localProjectPath: '/readonly',
      readWriteAccess: false,
    },
  ],
}))
vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    registry: {
      optional: () => undefined,
      observe: () => ({ value: entries }),
    },
  }),
}))
vi.mock('@src/lib/zookeeper/components/useRecentChatNavigation', () => ({
  useRecentChatNavigation: () => ({ open }),
}))

it('searches writable projects and keeps the draft visible until the destination opens', async () => {
  const navigation = Promise.withResolvers<boolean>()
  open.mockReturnValue(navigation.promise)
  const { result } = renderHook(() => ({
    home: useComposerDraft(firstPromptKey()),
    box: useComposerDraft(firstPromptKey('/box')),
  }))
  act(() => {
    result.current.home.draft.setText('Build an enclosure')
    result.current.box.draft.setText('Old first prompt')
  })
  render(<HomeProjectPicker />)
  const input = screen.getByRole('combobox', { name: 'Project' })
  fireEvent.click(input)
  expect(await screen.findByRole('option', { name: 'Hinge pin' })).toBeVisible()
  expect(screen.queryByRole('option', { name: 'View only' })).toBeNull()
  fireEvent.change(input, { target: { value: 'Box' } })
  expect(screen.queryByRole('option', { name: 'Hinge pin' })).toBeNull()
  fireEvent.click(screen.getByRole('option', { name: 'Box' }))
  expect(open).toHaveBeenCalledWith(entries[1])
  expect(result.current.home.text).toBe('Build an enclosure')
  await act(async () => {
    navigation.resolve(true)
    await navigation.promise
  })
  expect(result.current.home.text).toBe('')
  expect(result.current.box.text).toBe('Build an enclosure')
})

it('replaces the picker with the locked project name on a started conversation', () => {
  render(
    <HomeProjectPicker
      locked
      project={{
        metadata: { title: 'Hinge pin', readWriteAccess: true },
        contents: { path: '/pin', name: 'Pin', children: [] },
      }}
    />
  )
  expect(screen.queryByRole('combobox')).toBeNull()
  expect(screen.getByText('Hinge pin')).toBeVisible()
  expect(screen.getByLabelText('Project locked')).toBeVisible()
})
