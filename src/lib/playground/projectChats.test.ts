import { randomUUID } from 'node:crypto'
import {
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { requestChat } from '@src/lib/playground/projectChats'
import { expect, it, onTestFinished } from 'vitest'

async function project() {
  const path = await mkdtemp(join(tmpdir(), 'ranger-chat-'))
  onTestFinished(() =>
    rm(path, { force: true, recursive: true, maxRetries: 2 })
  )
  return path
}
const list = { type: 'chat', action: 'list' }
const turn = { prompt: 'Move the boat', reply: 'Done', includeInContext: true }

it('preserves access to other chats if a saved record is damaged', async () => {
  const folder = await project()
  const broken = randomUUID()
  const chatId = randomUUID()
  const append = { type: 'chat', action: 'append', chatId, turn }
  await requestChat(folder, append)
  await requestChat(folder, { ...append, chatId: broken })
  const dir = join(folder, 'chats', broken)
  await writeFile(join(dir, (await readdir(dir))[0]), '{')
  expect(await requestChat(folder, list)).toMatchObject({
    ok: true,
    chats: [{ id: chatId }],
    warning: expect.any(String),
    conversation: { id: chatId, turns: [turn] },
  })
})

it('resumes only active conversations, keeps archived turns and strips image references on disk', async () => {
  const folder = await project()
  const chatId = randomUUID()
  const append = {
    type: 'chat',
    action: 'append',
    chatId,
    turn: { ...turn, references: ['image-data'] },
  }
  expect(await requestChat(folder, append)).toMatchObject({
    ok: true,
    chats: [{ id: chatId, title: turn.prompt, archived: false }],
  })
  const dir = join(folder, 'chats', chatId)
  expect(
    JSON.parse(await readFile(join(dir, (await readdir(dir))[0]), 'utf8'))
  ).toEqual(turn)
  const conversation = { id: chatId, turns: [turn] }
  expect(await requestChat(folder, list)).toMatchObject({ conversation })
  expect(
    await requestChat(folder, { ...list, resume: null })
  ).not.toHaveProperty('conversation')
  expect(await requestChat(folder, { ...list, resume: chatId })).toMatchObject({
    conversation,
  })
  const archive = { type: 'chat', action: 'archive', chatId, archived: true }
  expect(await requestChat(folder, archive)).toMatchObject({
    chats: [{ archived: true }],
  })
  expect(await requestChat(folder, list)).not.toHaveProperty('conversation')
  expect(
    await requestChat(folder, { ...list, resume: chatId })
  ).not.toHaveProperty('conversation')
  expect(await requestChat(folder, append)).toMatchObject({ ok: false })
  expect(
    await requestChat(folder, { ...archive, archived: false })
  ).toMatchObject({ chats: [{ archived: false }] })
  expect(
    await requestChat(folder, { type: 'chat', action: 'open', chatId })
  ).toMatchObject({ conversation })
})

it('isolates conversations across projects and rejects invalid IDs, turns and linked chat folders', async () => {
  const a = await project()
  const b = await project()
  const chatId = randomUUID()
  const append = { type: 'chat', action: 'append', chatId, turn }
  await requestChat(a, append)
  expect(await requestChat(b, list)).toMatchObject({ chats: [] })
  expect(
    await requestChat(b, { type: 'chat', action: 'open', chatId })
  ).toMatchObject({ ok: false })
  expect(
    await requestChat(b, { ...append, chatId: '../outside' })
  ).toMatchObject({ ok: false })
  expect(
    await requestChat(b, {
      ...append,
      turn: { ...turn, prompt: 'x'.repeat(4001) },
    })
  ).toMatchObject({ ok: false })
  await symlink(join(a, 'chats', chatId), join(b, 'chats', chatId), 'junction')
  expect(await requestChat(b, append)).toMatchObject({ ok: false })
  expect(await requestChat(a, list)).toMatchObject({
    conversation: { id: chatId, turns: [turn] },
  })
})

it('retains overlapping writes from two windows and ignores unfinished records', async () => {
  const folder = await project()
  const chatId = randomUUID()
  const append = { type: 'chat', action: 'append', chatId, turn }
  await requestChat(folder, append)
  await writeFile(join(folder, 'chats', chatId, 'abandoned.tmp'), '{')
  const second = { ...turn, prompt: 'Where is it?' }
  const third = { ...turn, prompt: 'Restyle the bow' }
  await Promise.all(
    [second, third].map((turn) => requestChat(folder, { ...append, turn }))
  )
  expect(await requestChat(folder, list)).toMatchObject({
    conversation: {
      id: chatId,
      turns: expect.arrayContaining([turn, second, third]),
    },
  })
})

it('reopens an interrupted turn with all guidance and no private draft data', async () => {
  const folder = await project()
  const chatId = randomUUID()
  const append = { type: 'chat', action: 'append', chatId }
  const start = {
    turnId: randomUUID(),
    prompt: turn.prompt,
    reply: '',
    includeInContext: false,
  }
  const guided = { ...start, prompt: `${start.prompt}\n\nTo the west dock` }
  await requestChat(folder, {
    ...append,
    turn: { ...start, references: ['image-data'], playerView: 'scene' },
  })
  await requestChat(folder, { ...append, turn: guided })
  await requestChat(folder, { ...append, turn: start })
  const dir = join(folder, 'chats', chatId)
  const files = (await readdir(dir)).sort()
  expect(files).toHaveLength(3)
  expect(JSON.parse(await readFile(join(dir, files[0]), 'utf8'))).toEqual(start)
  const conversation = { id: chatId, turns: [guided] }
  expect(await requestChat(folder, list)).toMatchObject({ conversation })
  expect(
    await requestChat(folder, { ...list, action: 'open', chatId })
  ).toMatchObject({ conversation })
})

it('keeps each window’s reply in its original position despite late checkpoints', async () => {
  const folder = await project()
  const chatId = randomUUID()
  const append = { type: 'chat', action: 'append', chatId }
  const first = { ...turn, turnId: randomUUID(), includeInContext: false }
  const second = { ...turn, turnId: randomUUID() }
  const pending = { ...first, reply: '' }
  await requestChat(folder, { ...append, turn: pending })
  await requestChat(folder, { ...append, turn })
  await Promise.all(
    [first, second].map((turn) => requestChat(folder, { ...append, turn }))
  )
  await requestChat(folder, { ...append, turn: pending })
  await requestChat(folder, { ...append, turn })
  const other = randomUUID()
  await requestChat(folder, { ...append, chatId: other, turn: pending })
  expect(await requestChat(folder, { ...list, resume: chatId })).toMatchObject({
    conversation: { id: chatId, turns: [first, turn, second, turn] },
  })
  expect(await requestChat(folder, { ...list, resume: other })).toMatchObject({
    conversation: { id: other, turns: [pending] },
  })
})

it('rejects invalid turn IDs before recording a checkpoint or reply', async () => {
  const folder = await project()
  const append = { type: 'chat', action: 'append', chatId: randomUUID() }
  for (const turnId of [null, 1, '', '../outside', [randomUUID()]]) {
    expect(
      await requestChat(folder, { ...append, turn: { ...turn, turnId } })
    ).toMatchObject({ ok: false })
  }
  expect(await requestChat(folder, list)).toMatchObject({ chats: [] })
})
