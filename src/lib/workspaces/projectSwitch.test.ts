import { expect, it, vi } from 'vitest'
import {
  prepareProjectSwitch,
  type ProjectSwitchGuard,
} from '@src/lib/workspaces/projectSwitch'

it('leaves unguarded navigation synchronous', () => {
  expect(
    prepareProjectSwitch(() => [{ beforeSwitch: () => undefined }], 'a', 'b')
  ).toBeUndefined()
})

it('keeps every draft when a later owner declines', async () => {
  const commit = vi.fn()
  const guards = [
    { beforeSwitch: async () => ({ current: () => true, commit }) },
    { beforeSwitch: async () => undefined },
  ]
  expect(await prepareProjectSwitch(() => guards, 'a', 'b')).toBeUndefined()
  expect(commit).not.toHaveBeenCalled()
})

it.each(['changed', 'removed', 'approved'])(
  'rechecks all owners before any discard when %s',
  async (mode) => {
    let valid = true
    const commit = vi.fn()
    const guards: ProjectSwitchGuard[] = [
      { beforeSwitch: async () => ({ current: () => true, commit }) },
      { beforeSwitch: async () => ({ current: () => valid, commit }) },
    ]
    const finish = await prepareProjectSwitch(() => [...guards], 'a', 'b')
    if (mode === 'changed') valid = false
    if (mode === 'removed') guards.pop()
    expect(finish?.()).toBe(mode === 'approved')
    expect(commit).toHaveBeenCalledTimes(mode === 'approved' ? 2 : 0)
  }
)
