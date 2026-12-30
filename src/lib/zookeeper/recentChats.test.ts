import { expect, it } from 'vitest'
import {
  chatRows,
  chatsByProject,
  createChatViewPreference,
  trackUnread,
  filterChats,
} from '@src/lib/zookeeper/recentChats'
import type { ProjectCatalogEntry } from '@src/lib/projectLibraries/registry/catalog'
import type { ProjectConversationSummary } from '@src/lib/zookeeper/registry/projectConversations'

function project(name: string): ProjectCatalogEntry {
  return {
    id: name,
    name,
    localProjectPath: '/' + name,
    status: 'local',
    source: 'local',
    readWriteAccess: true,
  }
}
function chat(
  id: string,
  updatedAt: number,
  status: ProjectConversationSummary['status'] = 'working'
): ProjectConversationSummary {
  return {
    id,
    updatedAt,
    status,
    label: id,
    summaryLoading: false,
    preparing: false,
    queuedPromptCount: 0,
  }
}
const kit = project('Kit')
const frame = project('Frame')

it('keeps independent Area views and restores the latest personal choice', async () => {
  let saved: string | undefined
  const directory = {
    read: async () => saved,
    write: async (_name: string, text: string) => {
      saved = text
    },
  }
  const preference = createChatViewPreference(directory)
  const a = preference.open(),
    b = preference.open()
  await a.choose('By project')
  expect(b.view).toBe('Recent')
  expect(preference.open().view).toBe('By project')
  const restored = createChatViewPreference(directory)
  const first = restored.open(),
    second = restored.open()
  const loading = restored.load()
  await first.choose('Recent')
  await loading
  expect(first.view).toBe('Recent')
  expect(second.view).toBe('By project')
  expect(restored.open().view).toBe('Recent')
  expect(saved).toBe('Recent')
})

it('keeps the session choice after a failed save and retries on the next choice', async () => {
  const attempts: string[] = []
  const preference = createChatViewPreference({
    read: async () => undefined,
    write: async (_name, text) => {
      attempts.push(text)
      if (attempts.length === 1) throw new Error('Storage unavailable')
    },
  })
  const area = preference.open()
  await area.choose('By project')
  expect(preference.open().view).toBe('By project')
  await area.choose('Recent')
  expect(attempts).toEqual(['By project', 'Recent'])
})

it('combines duplicate conversations and first prompts across projects in activity order', () => {
  const rows = chatRows(
    [kit, frame],
    (p) =>
      p === kit
        ? [chat('Hub', 12), chat('Hub', 16), chat('Wheel', 3)]
        : [chat('Seat', 14)],
    [
      { projectPath: '/Kit', text: 'Pedals\nwith clips', updatedAt: 15 },
      { text: 'Make a housing', updatedAt: 9 },
    ]
  )
  expect(rows.map((row) => [row.projectName, row.label])).toEqual([
    ['Kit', 'Hub'],
    ['Kit', 'Pedals'],
    ['Frame', 'Seat'],
    ['New project', 'Make a housing'],
    ['Kit', 'Wheel'],
  ])
  expect(filterChats(rows, ' kit ').map((row) => row.label)).toEqual([
    'Hub',
    'Pedals',
    'Wheel',
  ])
  expect(filterChats(rows, 'SEAT').map((row) => row.projectName)).toEqual([
    'Frame',
  ])
  expect(filterChats(rows, 'clips')).toHaveLength(0)
})

it('matches equivalent accents in either chat titles or project names', () => {
  const rows = chatRows([project('Étau')], () => [chat('cafe\u0301', 1)], [])
  expect(rows).toHaveLength(1)
  expect(filterChats(rows, 'café')).toEqual(rows)
  expect(filterChats(rows, 'E\u0301tau')).toEqual(rows)
})

it('keeps activity order, separate projects with the same name and untargeted drafts', () => {
  const secondKit = { ...kit, id: 'other', localProjectPath: '/other/Kit' }
  const rows = chatRows(
    [kit, secondKit],
    (p) =>
      p === kit ? [chat('Hub', 12), chat('Wheel', 3)] : [chat('Bolt', 15)],
    [
      { projectPath: '/Kit', text: 'Pedals', updatedAt: 16 },
      { text: 'New design', updatedAt: 8 },
    ]
  )
  expect(
    [...chatsByProject(rows).values()].map((group) =>
      group.map((row) => row.label)
    )
  ).toEqual([['Pedals', 'Hub', 'Wheel'], ['Bolt'], ['New design']])
})

it('only counts new background outcomes once per conversation and clears on open', () => {
  const inbox = trackUnread()
  const update = (
    t: number,
    status: ProjectConversationSummary['status'],
    active?: string
  ) =>
    inbox.update(
      chatRows(
        [kit],
        () => [chat('Hub', t, status), chat('Wheel', t, 'working')],
        []
      ),
      active
    )
  expect(update(1, 'complete').size).toBe(0)
  expect(update(2, 'working').size).toBe(0)
  expect(update(3, 'question').size).toBe(1)
  expect(update(4, 'error').size).toBe(1)
  const rows = chatRows(
    [kit],
    () => [chat('Hub', 5, 'complete'), chat('Wheel', 5, 'complete')],
    []
  )
  expect(inbox.update(rows).size).toBe(2)
  expect(inbox.update(rows, rows[0].key)).toEqual(new Set([rows[1].key]))
  expect(inbox.update(rows, rows[1].key).size).toBe(0)
  expect(update(6, 'working').size).toBe(0)
  expect(update(7, 'interrupted').size).toBe(0)
  expect(update(8, 'error', rows[0].key).size).toBe(0)
})
