import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
} from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { contribute, Registry } from 'plankton'
import { signal } from '@preact/signals-core'
import { composerDrafts } from '@src/lib/zookeeper/registry/drafts'
import {
  homeComposerHandoff,
  homeComposerPrompts,
} from '@src/lib/zookeeper/registry/composer'
import { firstPromptKey } from '@src/lib/zookeeper/composerDrafts'
import { Composer } from '@src/lib/composer/Composer'
import { homeDestination } from '@src/lib/zookeeper/components/HomeProjectPicker'
import { useComposerDraft } from '@src/lib/zookeeper/components/composerDraft'
import {
  type HomeProjectEntry,
  homeProjectEntriesFacet,
  homeProjectLoadingLibraryIdsFacet,
  homeProjectSettledLibraryIdsFacet,
} from '@src/registry/contracts/homeProjects'

const open = vi.fn()
const entries: HomeProjectEntry[] = [
  {
    id: 'pin',
    libraryIds: ['hidden', 'personal'],
    title: 'Hinge pin',
    localProjectPath: '/pin',
    readWriteAccess: true,
  },
  {
    id: 'box',
    libraryIds: ['personal'],
    title: 'Box',
    localProjectPath: '/box',
    readWriteAccess: true,
  },
  {
    id: 'hidden',
    title: 'Hidden project',
    localProjectPath: '/hidden',
    readWriteAccess: true,
    libraryIds: ['hidden'],
  },
  {
    id: 'private',
    title: 'View only',
    localProjectPath: '/readonly',
    readWriteAccess: false,
  },
].map((entry) => ({
  ...entry,
  name: entry.id,
  status: 'local',
  source: 'local',
}))

let registry: Registry
const projects = signal(entries)
const loading = signal<string[]>([])
const settled = signal<string[]>([])
beforeEach(async () => {
  open.mockReset()
  registry = new Registry()
  projects.value = entries
  loading.value = []
  settled.value = []
  await registry.configure([
    composerDrafts,
    homeComposerHandoff,
    contribute(homeProjectEntriesFacet, () => projects.value),
    contribute(homeProjectLoadingLibraryIdsFacet, () => loading.value),
    contribute(homeProjectSettledLibraryIdsFacet, () => settled.value),
  ])
})
afterEach(() => registry.dispose())

vi.mock('@src/lib/homeProjects/visibility', () => ({
  visibleHomeLibraries: () => ({ ids: new Set(['personal']) }),
}))
vi.mock('@src/lib/boot', () => ({
  useApp: () => ({ registry }),
}))
vi.mock('@src/lib/zookeeper/components/useRecentChatNavigation', () => ({
  useRecentChatNavigation: () => ({ open }),
}))

async function chooseProject(...args: Parameters<typeof homeDestination>) {
  render(
    <Composer
      surface="conversation"
      label="Prompt"
      behaviors={[]}
      destination={homeDestination(...args)}
    />
  )
  expect(screen.queryByRole('combobox')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Add attachment' }))
  fireEvent.click(
    await screen.findByRole('menuitem', { name: 'Choose project…' })
  )
  return screen.findByRole('combobox', { name: 'Project' })
}

it('distinguishes discovery from an empty list of writable projects', async () => {
  projects.value = []
  await chooseProject()
  expect(screen.getByText('Loading projects…')).toBeVisible()
  act(() => {
    settled.value = ['personal']
    loading.value = ['personal']
  })
  expect(screen.getByText('Loading projects…')).toBeVisible()
  act(() => {
    loading.value = []
  })
  expect(screen.getByText('No matching writable projects')).toBeVisible()
  act(() => {
    projects.value = entries
  })
  expect(screen.getByRole('option', { name: 'Box' })).toBeVisible()
})

it('identifies same-named cloud projects before choosing a draft destination', async () => {
  const cloud = (id: string, title: string): HomeProjectEntry => ({
    id,
    title,
    name: id,
    remoteProjectId: id,
    projectPath: id,
    libraryIds: ['personal'],
    readWriteAccess: true,
    source: 'remote',
    status: 'cloud-only',
  })
  const other = cloud('second-22222222', 'E\u0301tau')
  projects.value = [
    cloud('first-11111111', 'Étau'),
    other,
    cloud('third-33333333', 'New project'),
    cloud('fourth-44444444', 'Plate'),
  ]
  open.mockResolvedValue(true)
  const { rerender } = render(<HomeProjectPicker />)
  fireEvent.click(screen.getByRole('combobox', { name: 'Project' }))
  for (const name of [
    '11111111 · Étau',
    '33333333 · New project',
    'New project',
    'Plate',
  ]) {
    expect(screen.getByRole('option', { name })).toBeVisible()
  }
  await act(async () => {
    fireEvent.click(
      screen.getByRole('option', { name: '22222222 · E\u0301tau' })
    )
  })
  expect(open).toHaveBeenCalledWith(other)
  rerender(
    <HomeProjectPicker
      project={{
        contents: { name: other.id, path: other.id, children: [] },
        metadata: { title: 'E\u0301tau', readWriteAccess: true },
        storage: { type: 'cloud', projectId: other.id },
      }}
    />
  )
  const closed = screen.getByRole('combobox', { name: 'Project' })
  expect(closed).toHaveAttribute('aria-expanded', 'false')
  expect(closed).toHaveAttribute('placeholder', '22222222 · E\u0301tau')
  expect(closed).toHaveAccessibleDescription('22222222 · E\u0301tau')
})

it('retargets a blank New chat only after the selected project opens', async () => {
  const sessions = registry.required(homeComposerPrompts)
  sessions.startDraft()
  const opening = Promise.withResolvers<boolean>()
  open.mockReturnValue(opening.promise)
  await chooseProject()
  fireEvent.click(await screen.findByRole('option', { name: 'Box' }))
  expect(sessions.draftRequest.peek()?.key).toBe(firstPromptKey())
  await act(async () => opening.resolve(true))
  expect(sessions.draftRequest.peek()?.key).toBe(firstPromptKey('/box'))
})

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
  const input = await chooseProject()
  fireEvent.click(input)
  expect(await screen.findByRole('option', { name: 'Hinge pin' })).toBeVisible()
  expect(screen.queryByRole('option', { name: 'View only' })).toBeNull()
  expect(screen.queryByRole('option', { name: 'Hidden project' })).toBeNull()
  expect(screen.getByRole('option', { name: 'Box' })).toBeVisible()
  fireEvent.change(input, { target: { value: 'Box' } })
  expect(screen.queryByRole('option', { name: 'Hinge pin' })).toBeNull()
  fireEvent.click(screen.getByRole('option', { name: 'Box' }))
  expect(open).toHaveBeenCalledWith(entries[1])
  expect(result.current.home.text).toBe('Build an enclosure')
  await act(async () => {
    navigation.resolve(true)
    await navigation.promise
  })
  expect(result.current.home.text).toBe('Build an enclosure')
  expect(result.current.box.text).toBe('Old first prompt')
})

it('keeps both prompts when returning from a Design draft to an unfinished project draft', async () => {
  open.mockResolvedValue(true)
  const { result } = renderHook(() => ({
    design: useComposerDraft(firstPromptKey()),
    box: useComposerDraft(firstPromptKey('/box')),
  }))
  const file = new File(['box'], 'box.kcl')
  act(() => {
    result.current.design.draft.setText('New idea')
    result.current.box.draft.setAttachments([{ file, isPastedText: false }])
  })
  await chooseProject()
  const box = await screen.findByRole('option', { name: 'Box' })
  await act(async () => {
    fireEvent.click(box)
  })
  expect(open).toHaveBeenLastCalledWith(entries[1])
  expect(result.current.design.text).toBe('New idea')
  expect(result.current.box.draft.attachments()[0].file).toBe(file)
  expect(result.current.box.text).toBe('')
})

it('switches away from a started Home chat without moving its project’s separate first draft', async () => {
  open.mockResolvedValue(true)
  const { result } = renderHook(() => ({
    pin: useComposerDraft(firstPromptKey('/pin')),
    box: useComposerDraft(firstPromptKey('/box')),
  }))
  act(() => {
    result.current.pin.draft.setText('Pin draft')
    result.current.box.draft.setText('Box draft')
  })
  await chooseProject(
    {
      metadata: { title: 'Hinge pin', readWriteAccess: true },
      contents: { path: '/pin', name: 'Pin', children: [] },
    },
    true
  )
  const box = await screen.findByRole('option', { name: 'Box' })
  await act(async () => {
    fireEvent.click(box)
  })
  expect(open).toHaveBeenLastCalledWith(entries[1])
  expect(result.current.pin.text).toBe('Pin draft')
  expect(result.current.box.text).toBe('Box draft')
})

it('keeps fixed destinations outside the draft and offers no switch or removal action', async () => {
  const send = vi.fn()
  render(
    <Composer
      surface="conversation"
      label="Prompt"
      initialText="Explain"
      behaviors={[]}
      destination={{
        kind: 'fixed',
        label: 'Hinge pin',
        description: 'Project locked to this conversation',
      }}
      onSubmit={send}
      attachmentSources={[
        { id: 'files', menu: { label: 'Attach files', run: vi.fn() } },
      ]}
    />
  )
  expect(
    screen.getByLabelText('Project locked to this conversation')
  ).toBeVisible()
  expect(screen.queryByRole('button', { name: /Remove/ })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  expect(send).toHaveBeenCalledWith('Explain')
  expect(screen.getByText('Hinge pin')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Add attachment' }))
  expect(
    await screen.findByRole('menuitem', { name: 'Attach files' })
  ).toBeVisible()
  expect(screen.queryByRole('menuitem', { name: /Choose project/ })).toBeNull()
})

it('searches beyond the first page and dismisses the chooser without navigating', async () => {
  projects.value = Array.from({ length: 75 }, (_, i) => ({
    ...entries[1],
    id: String(i),
    title: 'Part ' + i,
    localProjectPath: '/part' + i,
  }))
  const input = await chooseProject()
  expect(screen.getAllByRole('option')).toHaveLength(50)
  fireEvent.change(input, { target: { value: 'Part 73' } })
  expect(screen.getByRole('option', { name: 'Part 73' })).toBeVisible()
  fireEvent.keyDown(input, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(open).not.toHaveBeenCalled()
})

it('leaves the draft on Home when the project fails to open', async () => {
  open.mockResolvedValue(false)
  const { result } = renderHook(() => useComposerDraft(firstPromptKey()))
  act(() => result.current.draft.setText('An enclosure'))
  await chooseProject()
  fireEvent.click(screen.getByRole('option', { name: 'Box' }))
  expect(await screen.findByRole('alert')).toBeVisible()
  expect(result.current.text).toBe('An enclosure')
})
