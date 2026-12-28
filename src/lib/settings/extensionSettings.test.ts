import { createCatalogSettings } from '@src/lib/settings/initialSettings'
import { describe, expect, it } from 'vitest'
import { contribute, Registry, slot } from 'plankton'
import { editorPreferences } from '@src/lib/codeEditor/registry/settings'
import { autosavePreferences } from '@src/lib/save/autosave/registry/settings'
import { settingsFacet } from '@src/lib/settings/registry/contract'
import {
  instantiateSettings,
  mergeExtensionSettings,
} from '@src/lib/settings/extensionSettings'

describe('settings contributions', () => {
  it('removes one contributor without losing another in the same category', async () => {
    const registry = new Registry()
    const editor = slot([
      contribute(settingsFacet, () => ({ textEditor: editorPreferences })),
    ])
    try {
      await registry.configure([
        editor,
        contribute(settingsFacet, () => ({ textEditor: autosavePreferences })),
      ])
      expect(registry.get(settingsFacet).textEditor).toEqual({
        ...editorPreferences,
        ...autosavePreferences,
      })
      await registry.replace(editor, [])
      expect(registry.get(settingsFacet).textEditor).toEqual(
        autosavePreferences
      )
      const current = createCatalogSettings(registry.get(settingsFacet))
      expect(Object.keys(current.textEditor)).toEqual(['autosave'])
      await registry.configure([])
      expect(registry.get(settingsFacet)).toEqual({})
    } finally {
      await registry.dispose()
    }
  })

  it('rejects conflicting owners instead of silently replacing a definition', () => {
    const contribution = { textEditor: autosavePreferences }
    expect(() => mergeExtensionSettings([contribution, contribution])).toThrow(
      'textEditor.autosave'
    )
  })

  it('keeps editor values independent across application instances', () => {
    const first = instantiateSettings(editorPreferences)
    first.textWrapping.user = false
    expect(instantiateSettings(editorPreferences).textWrapping.current).toBe(
      true
    )
  })
})
