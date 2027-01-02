import { renderHook, act } from '@testing-library/react'
import { computed, signal } from '@preact/signals-core'
import { provide, Registry } from 'plankton'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import {
  createComposerDrafts,
  firstPromptKey,
} from '@src/lib/zookeeper/composerDrafts'
import { useComposerDraft } from '@src/lib/zookeeper/components/composerDraft'
import {
  composerDrafts,
  composerDraftService,
} from '@src/lib/zookeeper/registry/drafts'

let registry: Registry
vi.mock('@src/lib/boot', () => ({ useApp: () => ({ registry }) }))

const account = 'user-a'
const userId = signal<string>()
const auth = {
  isLoggedIn: computed(() => !!userId.value),
  user: computed(() => ({ id: userId.value })),
} as unknown as AuthRegistryService
const drafts = () => registry.required(composerDraftService).current.value

beforeEach(async () => {
  userId.value = account
  registry = new Registry()
  await registry.configure([composerDrafts, provide(authService, auth)])
})
afterEach(async () => {
  await registry.dispose()
  localStorage.clear()
  sessionStorage.clear()
})

it('remembers missing uploads separately from a paste across reloads and project moves', () => {
  const key = firstPromptKey()
  const reload = () => createComposerDrafts(account).drafts
  const draft = drafts().get(key)
  const file = (name: string) => ({
    file: new File(['private dimensions'], name),
    isPastedText: false,
  })
  const view = file('view.png')
  const sketch = file('sketch.png')
  const paste = { ...file('notes.txt'), isPastedText: true }
  draft.setText('Compare these')
  draft.setAttachments([view, sketch, paste])
  expect(Object.values(sessionStorage).sort()).toEqual(['2', 'paste'])

  const restored = reload()
  const home = restored.get(key)
  expect(home.attachments()).toEqual([])
  expect(createComposerDrafts('other').drafts.get(key).expectedUploads()).toBe(
    0
  )
  expect(restored.get('reply').expectedUploads()).toBe(0)
  home.setAttachments([paste, view])
  expect(home.missingPaste()).toBe(false)
  expect(home.expectedUploads()).toBe(2)
  restored.moveFirstPrompt(undefined, '/frame')
  expect(home.expectedUploads()).toBe(0)

  const after = reload().get(firstPromptKey('/frame'))
  expect(after.expectedUploads()).toBe(2)
  after.setAttachments([view, sketch])
  expect(after.expectedUploads()).toBe(0)
  expect(after.missingPaste()).toBe(true)
})

it('clears the upload reminder on dismissal or removing the file before reload', () => {
  const key = firstPromptKey()
  const reload = () => createComposerDrafts(account).drafts.get(key)
  const file = { file: new File(['9mm'], 'bore.txt'), isPastedText: false }
  const prompt = drafts().get(key)
  prompt.setAttachments([file])
  const restored = reload()
  expect(restored.expectedUploads()).toBe(1)
  restored.dismissMissingUploads()
  expect(reload().expectedUploads()).toBe(0)
  prompt.setAttachments([file])
  prompt.setAttachments([])
  expect(reload().expectedUploads()).toBe(0)
  prompt.setText('Use this')
  prompt.setAttachments([file])
  reload().setText('')
  expect(reload().expectedUploads()).toBe(0)
})

it('isolates first prompts, replies and files across sign-out and account switches', () => {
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
  expect(result.current.home.text).toBe('A private new project')
  expect(result.current.project.text).toBe('A private first prompt')
  expect(result.current.reply.text).toBe('A private reply')
  act(() => {
    userId.value = 'user-b'
  })
  expect(result.current.home.text).toBe('B draft')
  expect(result.current.reply.text).toBe('B reply')
})

it('restores conversation text and keeps live speech between the words around the selection', () => {
  const key = crypto.randomUUID()
  const savedKey = 'zds.zookeeper.user.' + account + '.draft.' + key
  localStorage.setItem(savedKey, 'Make a box in red')
  const { result, rerender } = renderHook(
    (id: string) => useComposerDraft(id),
    { initialProps: key }
  )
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
  expect(localStorage.getItem(savedKey)).toBe(result.current.text)
  act(() => draft.setText(''))
  expect(localStorage.getItem(savedKey)).toBeNull()
})

it('uses textarea offsets for dictation after a Windows line break', () => {
  const draft = drafts().get(firstPromptKey())
  const prompt = 'Plate\r\nUse 8 mm bolts'
  draft.setText(prompt)
  draft.startSpeech('Plate\nUse '.length, 'Plate\nUse 8 mm'.length)
  expect(draft.text()).toBe(prompt)
  draft.insertSpeech('10 mm', false)
  draft.insertSpeech('', false)
  expect(draft.text()).toBe('Plate\nUse 8 mm bolts')
  draft.insertSpeech('12 mm', true)
  expect(draft.text()).toBe('Plate\nUse 12 mm bolts')
  expect(draft.cursor()).toBe('Plate\nUse 12 mm'.length)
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

it('moves the missing paste reminder with a first prompt', () => {
  const cube = '/projects/cube'
  const home = firstPromptKey()
  const project = firstPromptKey(cube)
  const reload = () => createComposerDrafts(account).drafts
  const first = drafts().get(home)
  first.setText('Build this part')
  const part = { file: new File(['part'], 'part.txt'), isPastedText: true }
  const size = { file: new File(['size'], 'size.txt'), isPastedText: true }
  first.setAttachments([part, size])

  const restored = reload()
  restored.moveFirstPrompt(undefined, cube)
  const moved = restored.get(project)
  expect(moved.text()).toBe('Build this part')
  expect(moved.missingPaste()).toBe(true)
  expect(restored.get(home).missingPaste()).toBe(false)
  moved.setAttachments([part])
  restored.moveFirstPrompt(cube, undefined)
  expect(restored.get(home).missingPaste()).toBe(true)
  expect(restored.get(home).attachments()).toEqual([part])

  const again = reload()
  expect(again.get(project).missingPaste()).toBe(false)
  again.get(home).setAttachments([size])
  expect(again.get(home).missingPaste()).toBe(true)
  again.get(home).setAttachments([size, part])
  expect(again.get(home).missingPaste()).toBe(false)
})

it('warns about a missing paste only on its own draft after reload', () => {
  const key = firstPromptKey()
  const draft = drafts().get(key)
  const file = new File(['sizing notes'], 'notes.txt')
  draft.setAttachments([{ file, isPastedText: true }])
  expect(draft.missingPaste()).toBe(false)
  const reload = () => createComposerDrafts(account).drafts
  const restored = reload()
  expect(restored.get(key).missingPaste()).toBe(true)
  expect(restored.get(key).attachments()).toEqual([])
  expect(restored.get('reply').missingPaste()).toBe(false)
  expect(createComposerDrafts('other').drafts.get(key).missingPaste()).toBe(
    false
  )
  expect(Object.values(sessionStorage)).toEqual(['paste'])
  restored.get(key).setText('Use the dimensions below')
  restored.get(key).setAttachments([{ file, isPastedText: false }])
  expect(restored.get(key).missingPaste()).toBe(true)
  restored.get(key).setAttachments([])
  expect(restored.get(key).missingPaste()).toBe(true)
  restored.get(key).dismissMissingPaste()
  expect(reload().get(key).missingPaste()).toBe(false)
  draft.setAttachments([{ file, isPastedText: true }])
  draft.setAttachments([])
  expect(reload().get(key).missingPaste()).toBe(false)
})

it('keeps the reminder until all missing pastes are replaced or dismissed', () => {
  const key = firstPromptKey('/frame')
  const reload = () => createComposerDrafts(account).drafts.get(key)
  const width = { file: new File(['wide'], 'width.txt'), isPastedText: true }
  const depth = { file: new File(['deep'], 'depth.txt'), isPastedText: true }
  const draft = drafts().get(key)
  draft.setText('Size this part')
  draft.setAttachments([width, depth])

  const partial = reload()
  partial.setAttachments([depth])
  expect(partial.missingPaste()).toBe(true)
  partial.setAttachments([])
  expect(partial.missingPaste()).toBe(true)
  partial.setAttachments([depth])

  const retry = reload()
  retry.setAttachments([width, { ...depth, isPastedText: false }])
  expect(retry.missingPaste()).toBe(true)
  retry.setAttachments([width, depth])
  expect(retry.missingPaste()).toBe(false)

  const next = reload()
  next.setAttachments([width])
  next.dismissMissingPaste()
  expect(next.missingPaste()).toBe(false)
  expect(Object.values(sessionStorage)).toEqual(['paste'])
  const single = reload()
  expect(single.missingPaste()).toBe(true)
  single.setAttachments([width])
  expect(single.missingPaste()).toBe(false)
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
  await reloaded.configure([composerDrafts, provide(authService, auth)])
  const restored = reloaded.required(composerDraftService).current.value
  expect(restored.firstPrompts.value).toMatchObject([
    { projectPath: path, text: 'Sketch a bracket\nwith two holes' },
  ])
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
  await act(() =>
    registry.configure([composerDrafts, provide(authService, auth)])
  )
  expect(result.current.text).toBe('Before removal')
})
