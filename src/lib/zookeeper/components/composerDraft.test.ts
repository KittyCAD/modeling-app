import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { createMemoryFileSystem } from '@src/lib/fs-zds/memory'
import nodefs from '@src/lib/fs-zds/nodefs'
import { createFileOperationsScheduler } from '@src/lib/fileSystem/scheduler'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { personalCollectionsFacet } from '@src/lib/resources/registry/contract'
import { parseResourceName } from '@src/lib/resources/directory'
import { renderHook, act, waitFor } from '@testing-library/react'
import { computed, signal } from '@preact/signals-core'
import { provide, Registry } from 'plankton'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import { firstPromptKey } from '@src/lib/zookeeper/composerDrafts'
import { useComposerDraft } from '@src/lib/zookeeper/components/composerDraft'
import {
  composerDrafts,
  composerDraftService,
} from '@src/lib/zookeeper/registry/drafts'

vi.mock('@src/env', async (original) => ({
  ...(await original()),
  getEnvironmentNameFromEnv: () => 'test',
}))
vi.mock('@src/lib/desktop', () => ({
  getAppSettingsFilePath: async () => '/user/settings.toml',
}))
let scheduler: ReturnType<typeof createFileOperationsScheduler>
let registry: Registry
function extensions() {
  return [
    composerDrafts,
    provide(authService, auth),
    provide(fileOperationsService, scheduler.operations),
  ]
}
async function saved() {
  const file = parseResourceName('drafts.json')
  if (file instanceof Error) throw file
  const collection = registry
    .get(personalCollectionsFacet)
    .find((item) => item.id === 'zookeeper.drafts')
  return collection?.directory()?.read(file)
}
vi.mock('@src/lib/boot', () => ({ useApp: () => ({ registry }) }))

const account = 'user-a'
const userId = signal<string>()
const auth = {
  isLoggedIn: computed(() => !!userId.value),
  user: computed(() => ({ id: userId.value })),
} as unknown as AuthRegistryService
const drafts = () => registry.required(composerDraftService).current.value

beforeEach(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  const fs = createMemoryFileSystem(nodefs.impl)
  await fs.mkdir('/user', { recursive: true })
  scheduler = createFileOperationsScheduler(fs)
  userId.value = account
  registry = new Registry()
  await registry.configure(extensions())
})
afterEach(async () => {
  await registry.dispose()
  await scheduler.dispose()
  localStorage.clear()
})

it('isolates first prompts, replies and files across sign-out and account switches', async () => {
  const path = '/projects/shared'
  const { result } = renderHook(() => ({
    home: useComposerDraft(firstPromptKey()),
    project: useComposerDraft(firstPromptKey(path)),
    reply: useComposerDraft('shared-chat'),
  }))
  const oldReply = result.current.reply.draft
  act(() => {
    result.current.home.draft.setText('A private new project')
    result.current.project.draft.setText('A private first prompt')
    oldReply.setText('A private reply')
    oldReply.setAttachments([
      { file: new File(['A'], 'A.kcl'), isPastedText: false },
    ])
  })
  act(() => {
    userId.value = undefined
  })
  expect(drafts().firstPrompts.value).toEqual([])
  expect(result.current.home.text).toBe('')
  expect(result.current.reply.text).toBe('')
  expect(result.current.reply.attachments).toEqual([])
  act(() => {
    userId.value = 'user-b'
  })
  expect(drafts().firstPrompts.value).toEqual([])
  expect(result.current.home.text).toBe('')
  expect(result.current.project.text).toBe('')
  expect(result.current.reply.text).toBe('')
  act(() => {
    result.current.home.draft.setText('B draft')
    result.current.reply.draft.setText('B reply')
    oldReply.setText('Late update from A')
  })
  expect(result.current.reply.text).toBe('B reply')
  expect(drafts().firstPrompts.value).toMatchObject([{ text: 'B draft' }])
  act(() => {
    userId.value = account
  })
  await waitFor(() =>
    expect(result.current.home.text).toBe('A private new project')
  )
  expect(result.current.project.text).toBe('A private first prompt')
  expect(result.current.reply.text).toBe('A private reply')
  act(() => {
    userId.value = 'user-b'
  })
  await waitFor(() => expect(result.current.home.text).toBe('B draft'))
  expect(result.current.reply.text).toBe('B reply')
})

it('restores conversation text and keeps live speech between the words around the selection', async () => {
  const key = crypto.randomUUID()
  const savedKey = 'zds.zookeeper.user.' + account + '.draft.' + key
  await registry.configure([])
  localStorage.setItem(savedKey, 'Make a box in red')
  const promptsKey = 'zds.zookeeper.user.' + account + '.firstPrompts'
  localStorage.setItem(
    promptsKey,
    JSON.stringify([{ text: 'Home draft', updatedAt: 123 }])
  )
  await registry.configure(extensions())
  const { result, rerender } = renderHook(
    (id: string) => useComposerDraft(id),
    { initialProps: key }
  )
  await waitFor(() => expect(result.current.text).toBe('Make a box in red'))
  expect(drafts().get(firstPromptKey()).text()).toBe('Home draft')
  await waitFor(() => expect(localStorage.getItem(savedKey)).toBeNull())
  expect(localStorage.getItem(promptsKey)).toBeNull()
  const { draft } = result.current
  act(() => {
    draft.startSpeech(7, 10)
    draft.insertSpeech('small', false)
  })
  expect(result.current.text).toBe('Make a small in red')
  act(() => {
    draft.insertSpeech('small bracket', true)
    draft.insertSpeech('with holes', true)
  })
  rerender(crypto.randomUUID())
  expect(result.current.text).toBe('')
  rerender(key)
  expect(result.current.text).toBe('Make a small bracket with holes in red')
  await expect.poll(saved).toContain(result.current.text)
  act(() => draft.setText(''))
  await expect.poll(saved).not.toContain(key)
  expect(localStorage.getItem(savedKey)).toBeNull()
})

it('shares one unsent first prompt per project across Home, Design and Recent Chats', () => {
  const projectA = '/projects/cube'
  const projectB = '/projects/sphere'
  const { result } = renderHook(() => ({
    home: useComposerDraft(firstPromptKey(projectA)),
    design: useComposerDraft(firstPromptKey(projectA)),
    other: useComposerDraft(firstPromptKey(projectB)),
  }))
  act(() => result.current.home.draft.setText('Make a cube'))
  expect(result.current.design.text).toBe('Make a cube')
  act(() => result.current.design.draft.setText('Make a red cube'))
  expect(result.current.home.text).toBe('Make a red cube')
  expect(result.current.other.text).toBe('')
  expect(drafts().firstPrompts.value).toMatchObject([
    { projectPath: projectA, text: 'Make a red cube' },
  ])
  act(() => result.current.home.draft.setText(''))
  expect(drafts().firstPrompts.value).toHaveLength(0)
})

it('moves a prompt and its attachments both ways, preserving the destination when the source is empty', () => {
  const cube = '/projects/cube'
  const gear = '/projects/gear'
  const { result } = renderHook(() => ({
    newProject: useComposerDraft(firstPromptKey()),
    cube: useComposerDraft(firstPromptKey(cube)),
    gear: useComposerDraft(firstPromptKey(gear)),
  }))
  const screenshot = new File(['image'], 'screenshot.png')
  act(() => {
    result.current.newProject.draft.setText('Trace this screenshot')
    result.current.newProject.draft.setAttachments([
      { file: screenshot, isPastedText: false },
    ])
    result.current.gear.draft.setText('Replace me')
    drafts().moveFirstPrompt(undefined, cube)
  })
  expect(result.current.newProject.text).toBe('')
  expect(result.current.cube.text).toBe('Trace this screenshot')
  expect(result.current.cube.attachments[0].file).toBe(screenshot)
  act(() => drafts().moveFirstPrompt(cube, gear))
  expect(result.current.cube.attachments).toHaveLength(0)
  expect(drafts().firstPrompts.value).toMatchObject([
    { projectPath: gear, text: 'Trace this screenshot' },
  ])
  act(() => drafts().moveFirstPrompt(cube, gear))
  expect(result.current.gear.text).toBe('Trace this screenshot')
  act(() => drafts().moveFirstPrompt(gear, undefined))
  expect(result.current.newProject.text).toBe('Trace this screenshot')
  expect(result.current.gear.text).toBe('')
  act(() => result.current.newProject.draft.setText(''))
  expect(drafts().firstPrompts.value).toHaveLength(1)
  act(() => result.current.newProject.draft.setAttachments([]))
  expect(drafts().firstPrompts.value).toHaveLength(0)
})

it('lists saved project drafts before their composers mount after a reload', async () => {
  const path = '/projects/[bracket,01]'
  const { result } = renderHook(() => useComposerDraft(firstPromptKey(path)))
  act(() => {
    result.current.draft.setText('Sketch a bracket\nwith two holes')
    result.current.draft.setAttachments([
      { file: new File(['test'], 'part.kcl'), isPastedText: false },
    ])
  })
  await using reloaded = new Registry()
  await reloaded.configure(extensions())
  const restored = reloaded.required(composerDraftService).current.value
  await waitFor(() =>
    expect(restored.firstPrompts.value).toMatchObject([
      { projectPath: path, text: 'Sketch a bracket\nwith two holes' },
    ])
  )
  const draft = restored.get(firstPromptKey(path))
  expect(draft.text()).toBe('Sketch a bracket\nwith two holes')
  expect(draft.attachments()).toEqual([])
})

it('detaches old drafts when the registry removes the service', async () => {
  const { result } = renderHook(() => useComposerDraft('reply'))
  const old = result.current.draft
  act(() => old.setText('Before removal'))
  await act(() => registry.configure([]))
  expect(result.current.text).toBe('')
  old.setText('Late result')
  await act(() => registry.configure(extensions()))
  await waitFor(() => expect(result.current.text).toBe('Before removal'))
})

it('isolates memory-only drafts when no file provider is installed', async () => {
  await registry.configure([composerDrafts, provide(authService, auth)])
  const home = drafts().get(firstPromptKey())
  home.setText('Private')
  userId.value = 'user-b'
  expect(drafts().get(firstPromptKey()).text()).toBe('')
  home.setText('Late')
  expect(drafts().firstPrompts.value).toEqual([])
})
