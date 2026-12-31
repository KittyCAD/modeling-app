import { randomUUID } from 'node:crypto'
import {
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  writeFile,
} from 'node:fs/promises'
import { join } from 'node:path'
import type {
  AgentResponse,
  ChatSummary,
  ChatTurn,
} from '@src/lib/playground/agentProtocol'
import { isRecord } from '@src/lib/utils'

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const turnFile = /^\d{13}-[0-9a-f-]{36}\.json$/
const statusFile = /^\d{13}-[0-9a-f-]{36}\.(archived|restored)$/

function chatTurn(value: unknown): ChatTurn | undefined {
  if (!isRecord(value)) {
    return
  }
  const { prompt, reply, includeInContext, turnId } = value
  if (
    typeof prompt !== 'string' ||
    !prompt.trim() ||
    prompt.length > 4000 ||
    typeof reply !== 'string' ||
    reply.length > 4000 ||
    typeof includeInContext !== 'boolean' ||
    (turnId !== undefined && (typeof turnId !== 'string' || !uuid.test(turnId)))
  ) {
    return
  }
  // Never copy references, scene snapshots or arbitrary IPC fields to disk.
  return { prompt, reply, includeInContext, ...(turnId && { turnId }) }
}

async function readTurn(folder: string, name: string) {
  const path = join(folder, name)
  const info = await lstat(path)
  if (!info.isFile() || info.nlink !== 1 || info.size > 64 * 1024) {
    return Promise.reject(new Error('Invalid chat file'))
  }
  const value = chatTurn(JSON.parse(await readFile(path, 'utf8')))
  if (!value) {
    return Promise.reject(new Error('Invalid chat turn'))
  }
  return value
}

// Immutable records avoid a read/modify/write race between two project windows.
// Interrupted writes leave only an ignored temporary file. Restoring a world
// revision does not roll back the player's conversations.
async function save(
  folder: string,
  suffix: string,
  text: string,
  last?: string
) {
  const stamp = Math.max(Date.now(), last ? Number(last.slice(0, 13)) + 1 : 0)
  const name = `${String(stamp)}-${randomUUID()}`
  const pending = join(folder, `${name}.tmp`)
  await writeFile(pending, text, { flag: 'wx', mode: 0o600 })
  await rename(pending, join(folder, name + suffix))
}

async function inspect(folder: string) {
  if (!(await lstat(folder)).isDirectory()) {
    return Promise.reject(new Error('Expected a chat directory'))
  }
  const names = (await readdir(folder)).sort()
  const status = names.filter((n) => statusFile.test(n)).at(-1)
  return {
    files: names.filter((n) => turnFile.test(n)),
    status,
    archived: status?.endsWith('.archived') ?? false,
  }
}

async function list(root: string) {
  const chats: ChatSummary[] = []
  let warning: string | undefined
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !uuid.test(entry.name)) {
      continue
    }
    try {
      const folder = join(root, entry.name)
      const { files, archived } = await inspect(folder)
      const last = files.at(-1)
      if (!last) {
        continue
      }
      const first = await readTurn(folder, files[0])
      chats.push({
        id: entry.name,
        title: first.prompt.trim().replace(/\s+/g, ' ').slice(0, 90),
        updatedAt: Number(last.slice(0, 13)),
        archived,
      })
    } catch {
      // One damaged conversation must not hide the rest of a project.
      warning = 'Some chats could not be read. Check the project chat folder.'
    }
  }
  chats.sort((a, b) => b.updatedAt - a.updatedAt)
  return { chats, warning }
}

/** The project host validates and owns the parent. Clients supply only opaque thread IDs. */
export async function requestChat(
  parent: string,
  input: unknown
): Promise<AgentResponse> {
  const invalid = { ok: false, error: 'Invalid conversation request.' } as const
  if (!isRecord(input) || input.type !== 'chat') {
    return invalid
  }
  const { action, chatId } = input
  if (action !== 'list' && (typeof chatId !== 'string' || !uuid.test(chatId))) {
    return invalid
  }
  try {
    const root = join(parent, 'chats')
    await mkdir(root, { recursive: true, mode: 0o700 })
    if (!(await lstat(root)).isDirectory()) {
      return invalid
    }
    if (action !== 'list' && typeof chatId === 'string') {
      const folder = join(root, chatId)
      if (action === 'append') {
        const turn = chatTurn(input.turn)
        if (!turn) {
          return invalid
        }
        await mkdir(folder, { recursive: true, mode: 0o700 })
        const { files, archived } = await inspect(folder)
        if (archived) {
          return {
            ok: false,
            error: 'Restore this conversation before continuing it.',
          }
        }
        await save(folder, '.json', JSON.stringify(turn), files.at(-1))
      } else if (action === 'archive' && typeof input.archived === 'boolean') {
        const { files, archived, status } = await inspect(folder)
        if (!files.length) {
          return invalid
        }
        if (input.archived !== archived) {
          await save(
            folder,
            input.archived ? '.archived' : '.restored',
            '',
            status
          )
        }
      } else if (action !== 'open') {
        return invalid
      }
    }
    const { chats, warning } = await list(root)
    const selected =
      action === 'list'
        ? chats.find(
            (c) =>
              !c.archived &&
              (input.resume === undefined || c.id === input.resume)
          )
        : action === 'open'
          ? chats.find((c) => c.id === chatId)
          : undefined
    if (action === 'open' && (!selected || selected.archived)) {
      return invalid
    }
    if (!selected) {
      return { ok: true, type: 'chat', chats, warning }
    }
    const folder = join(root, selected.id)
    const { files } = await inspect(folder)
    const turns = new Map<string, ChatTurn>()
    try {
      for (const file of files) {
        const turn = await readTurn(folder, file)
        const key = turn.turnId ?? file
        const previous = turns.get(key)
        // Checkpoints can arrive after the reply or a later correction.
        if (
          !previous ||
          (!previous.reply &&
            (turn.reply || turn.prompt.length > previous.prompt.length))
        ) {
          turns.set(key, turn)
        }
      }
    } catch {
      const error = 'Could not read this conversation. Try another chat.'
      return action === 'list'
        ? { ok: true, type: 'chat', chats, warning: error }
        : { ok: false, error }
    }
    return {
      ok: true,
      type: 'chat',
      chats,
      warning,
      conversation: { id: selected.id, turns: [...turns.values()] },
    }
  } catch {
    return {
      ok: false,
      error:
        'Could not access the chat archive. Check the project folder and permissions.',
    }
  }
}
