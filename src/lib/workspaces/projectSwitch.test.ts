import { expect, it, vi } from 'vitest'
import {
  changesProject,
  switchWarnings,
} from '@src/lib/workspaces/projectSwitch'

it('checks only a change of project, including an open from Home', () => {
  expect(changesProject('/home', '/project/a')).toBe(true)
  expect(changesProject('/project/a', '/project/a')).toBe(false)
  expect(changesProject('/project/a', '/home')).toBe(false)
  expect(changesProject('/project/a', '/project/b')).toBe(true)
})
it('collects independent warnings and picks up newly dirty owners', () => {
  let dirty = false
  const check = vi.fn(() => dirty && 'Draft')
  const checks = [check, () => 'Quote', () => 'Quote']
  expect(switchWarnings([])).toEqual([])
  expect(switchWarnings(checks)).toEqual(['Quote'])
  dirty = true
  expect(switchWarnings(checks)).toEqual(['Draft', 'Quote'])
  expect(check).toHaveBeenCalledTimes(2)
  expect(switchWarnings([...checks, () => new Error('Busy')])).toEqual(
    new Error('Busy')
  )
})
