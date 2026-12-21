import { expect, it } from 'vitest'
import {
  chatRows,
  chatsByProject,
  createChatViewPreference,
  trackUnread,
  filterChats,
} from '@src/lib/zookeeper/recentChats'
import type { HomeProjectEntry } from '@src/registry/contracts/homeProjects'
import type { ProjectConversationSummary } from '@src/lib/zookeeper/registry/projectConversations'

function project(name: string): HomeProjectEntry {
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

it('restores the last Chats view for each account after a reload', ({
  onTestFinished,
}) => {
  onTestFinished(() => localStorage.clear())
  const first = createChatViewPreference('alice')
  expect(first.current).toBe('Recent')
  first.remember('By project')
  expect(createChatViewPreference('bob').current).toBe('Recent')
  const restored = createChatViewPreference('alice')
  expect(restored.current).toBe('By project')
  restored.remember('Recent')
  expect(createChatViewPreference('alice').current).toBe('Recent')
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
