import { afterEach, expect, it, vi } from 'vitest'
import { createApplicationActivity } from '@src/lib/zookeeper/applicationActivity'

afterEach(() => localStorage.clear())

it('reverses a group in reverse order, preserving subsequent edits and irreversible steps', async () => {
  const calls: string[] = []
  const history = createApplicationActivity()
  const group = history.turn('chat', 'request')
  group.record({
    label: 'First',
    undo: () => {
      calls.push('first')
      return true
    },
  })
  group.record({
    label: 'User edited',
    undo: () => {
      calls.push('stale')
      return false
    },
    canUndo: () => false,
  })
  group.record({
    label: 'Last',
    undo: () => {
      calls.push('last')
      return true
    },
  })
  group.record({ label: 'No undo' })
  await group.undo()
  expect(calls).toEqual(['last', 'first'])
  expect(group.notice.value).toContain('User edited')
  expect(group.actions.value).toHaveLength(4)
  expect(history.turn('other', 'request').actions.value).toHaveLength(0)
})

it('waits for explicit Continue, rechecking an active interaction even on a second click', () => {
  const group = createApplicationActivity().turn('one', 'second')
  const resume = vi.fn()
  let blocked = true
  group.pause(
    'Sketch',
    () => (blocked ? 'Finish the sketch first.' : undefined),
    resume
  )
  group.continue()
  expect(group.notice.value).toContain('Finish')
  expect(resume).not.toHaveBeenCalled()
  blocked = false
  group.continue()
  group.continue()
  expect(resume).toHaveBeenCalledTimes(1)
})

it('only retires Continue for the chat that received a new prompt', () => {
  const activity = createApplicationActivity()
  const old = activity.turn('one', 'first')
  const resume = vi.fn()
  old.record({ label: 'Opened Code' })
  old.pause('Sketch', () => undefined, resume)
  const other = activity.turn('two', 'first')
  other.pause('Measure', () => undefined, resume)
  activity.turn('one', 'second')
  expect(old.pending.value).toBeUndefined()
  expect(old.actions.value).toEqual([{ label: 'Opened Code' }])
  old.continue()
  expect(resume).not.toHaveBeenCalled()
  other.continue()
  expect(resume).toHaveBeenCalledOnce()
})

it('restores the action labels on replay without keeping stale Undo or Continue actions', () => {
  const current = createApplicationActivity().turn('restore', 'approval')
  current.record({ label: 'Opened Code', undo: () => true })
  current.pause('Sketch', () => undefined, vi.fn())
  const replay = createApplicationActivity().lookup('restore', 'approval')
  expect(replay?.actions.value).toEqual([{ label: 'Opened Code' }])
  expect(replay?.pending.value).toBeUndefined()
})
