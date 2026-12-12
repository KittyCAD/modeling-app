import { equal } from 'node:assert/strict'
import { test } from 'node:test'
import { createSettings } from './settings.ts'

test('an extension supplies its default and a saved setting survives a new settings instance', () => {
  const setting = {
    id: 'test-extension.enabled',
    group: 'Test extension',
    label: 'Enabled',
    defaultValue: true,
  }
  let snapshot = '{"version":1,"values":{"test-extension.enabled":"invalid"}}'
  const storage = {
    read: () => snapshot,
    write: (next: string) => { snapshot = next },
  }
  const settings = createSettings(storage)
  const enabled = settings.observe(setting)
  equal(enabled.value, true)
  settings.set(setting, false)
  equal(enabled.value, false)
  equal(createSettings(storage).read(setting), false)
})

test('a choice restores a supported value and falls back when the extension removes it', () => {
  const projection = {
    id: 'viewport.projection', label: 'Projection', group: 'Viewport', defaultValue: 'orthographic',
    options: [{ label: 'Orthographic', value: 'orthographic' }, { label: 'Perspective', value: 'perspective' }],
  }
  let snapshot = '{"version":1,"values":{"viewport.projection":"isometric"}}'
  const storage = { read: () => snapshot, write: (next: string) => { snapshot = next } }
  const settings = createSettings(storage)
  equal(settings.read(projection), 'orthographic')
  settings.set(projection, 'perspective')
  equal(createSettings(storage).read(projection), 'perspective')
  equal(createSettings(storage).read({ ...projection, options: projection.options.slice(0, 1) }), 'orthographic')
})
