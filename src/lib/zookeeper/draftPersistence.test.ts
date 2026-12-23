import { afterEach, expect, it, vi } from 'vitest'
import {
  createComposerDrafts,
  firstPromptKey,
} from '@src/lib/zookeeper/composerDrafts'
import { draftPersistence } from '@src/lib/zookeeper/draftPersistence'

afterEach(() => localStorage.clear())

function setup() {
  let content: string | undefined
  const directory = {
    read: vi.fn(async () => content),
    write: vi.fn(async (_name: string, value: string) => {
      content = value
    }),
    remove: vi.fn(async () => {
      content = undefined
    }),
  }
  function open() {
    const storage = draftPersistence({
      directory,
      accountId: 'test',
      environment: 'test',
    })
    const session = createComposerDrafts(storage.save)
    storage.load(session.restore)
    return session
  }
  return { directory, open, content: () => content }
}

it('keeps edits and clears made before loading finishes and restores untouched drafts', async () => {
  const { directory, open, content } = setup()
  const read = Promise.withResolvers<string>()
  directory.read.mockReturnValueOnce(read.promise)
  const { drafts } = open()
  const home = drafts.get(firstPromptKey())
  home.setText('New prompt')
  drafts.get('reply').setText('')
  const project = firstPromptKey('/project')
  drafts
    .get(project)
    .setAttachments([
      { file: new File(['bytes'], 'private.png'), isPastedText: false },
    ])
  read.resolve(
    JSON.stringify({
      version: 1,
      drafts: [firstPromptKey(), 'reply', project].map((key) => ({
        key,
        text: 'Saved',
        updatedAt: 1,
      })),
    })
  )
  await expect.poll(content).toContain('New prompt')
  expect(content()).not.toContain('reply')
  expect(content()).not.toContain('private.png')
  expect(home.text()).toBe('New prompt')
  expect(drafts.get(project).text()).toBe('Saved')
  expect(drafts.get(project).attachments()).toHaveLength(1)
  expect(content()).toContain('Saved')
})

it('keeps the browser copy after a failed import and retries on the next edit', async () => {
  const key = 'zds.zookeeper.user.test.draft.reply'
  localStorage.setItem(key, 'Saved')
  const { directory, open, content } = setup()
  directory.write.mockRejectedValueOnce(new Error('Disk full'))
  const { drafts } = open()
  await expect.poll(() => directory.write.mock.calls.length).toBe(1)
  expect(localStorage.getItem(key)).toBe('Saved')
  expect(drafts.get('reply').text()).toBe('Saved')
  drafts.get(firstPromptKey()).setText('Another prompt')
  await expect.poll(() => localStorage.getItem(key)).toBeNull()
  expect(content()).toContain('Saved')
  expect(content()).toContain('Another prompt')
})

it('orders a clear after an in-flight write across reopening the same account', async () => {
  const { directory, open, content } = setup()
  const write = Promise.withResolvers<undefined>()
  const original = directory.write.getMockImplementation()!
  directory.write.mockImplementationOnce(async (name, value) => {
    await write.promise
    await original(name, value)
  })
  const session = open()
  const reply = session.drafts.get('reply')
  reply.setText('Sending')
  await expect.poll(() => directory.write.mock.calls.length).toBe(1)
  reply.setText('')
  session.dispose(() => {})
  reply.setText('Late')
  const restored = open()
  write.resolve(undefined)
  await expect.poll(() => directory.read.mock.calls.length).toBe(3)
  expect(content()).toBeUndefined()
  expect(restored.drafts.get('reply').text()).toBe('')
})
