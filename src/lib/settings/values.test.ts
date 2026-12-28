import { describe, expect, it, vi } from 'vitest'
import { createSettings } from '@src/lib/settings/initialSettings'
import { SettingsValues } from '@src/lib/settings/values'

describe('Settings values without a machine', () => {
  it('tracks the source of equal overrides and resets a level independently', () => {
    const values = new SettingsValues(createSettings())
    const unit = values.current.value.modeling.defaultUnit
    expect(unit.source.value).toBe('default')
    values.set('modeling.defaultUnit', 'user', 'cm')
    values.set('modeling.defaultUnit', 'project', 'cm')
    expect(unit.source.value).toBe('project')
    values.set('modeling.defaultUnit', 'user', 'in')
    expect(unit.current).toBe('cm')
    values.reset('project')
    expect(unit.current).toBe('in')
    expect(unit.source.value).toBe('user')
  })

  it('keeps a newer preview visible while persisting an earlier accepted edit', async () => {
    const values = new SettingsValues(createSettings())
    const token = {}
    values.preview('modeling.defaultUnit', 'user', 'in', token)
    values.set('modeling.defaultUnit', 'user', 'cm', {})
    await values.persist(undefined, async (settings) => {
      expect(settings.modeling.defaultUnit.user).toBe('cm')
      expect(values.current.value.modeling.defaultUnit.current).toBe('in')
    })
    values.set('modeling.defaultUnit', 'user', 'in', token)
    await values.persist(undefined, async (settings) => {
      expect(settings.modeling.defaultUnit.user).toBe('in')
    })
  })

  it('skips a closed session in the queue and continues after a failed write', async () => {
    const values = new SettingsValues(createSettings())
    const pending = Promise.withResolvers<undefined>()
    const first = values.persist(undefined, () => pending.promise)
    const session = new AbortController()
    const project = {
      path: '/A',
      name: 'A',
      readWriteAccess: true,
      signal: session.signal,
    }
    const write = vi.fn(async () => {})
    const stale = values.persist(project, write)
    session.abort()
    values.set('modeling.defaultUnit', 'user', 'in')
    const last = values.persist(undefined, async (settings) => {
      expect(settings.modeling.defaultUnit.user).toBe('in')
    })
    values.set('modeling.defaultUnit', 'user', 'cm')
    pending.reject(new Error('failed write'))
    await expect(first).rejects.toThrow('failed write')
    await expect(stale).rejects.toMatchObject({ name: 'AbortError' })
    await last
    expect(write).not.toHaveBeenCalled()
  })
})
