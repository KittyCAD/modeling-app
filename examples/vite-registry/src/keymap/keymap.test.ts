import { equal } from 'node:assert/strict'
import { test } from 'node:test'
import { matchesChord } from './keymap.ts'

test('Mod follows the platform and extra modifiers do not run a binding', () => {
  const ctrlK = { key: 'k', code: 'KeyK', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false }
  const cmdK = { ...ctrlK, ctrlKey: false, metaKey: true }
  equal(matchesChord('mod+k', ctrlK, false), true)
  equal(matchesChord('mod+k', cmdK, true), true)
  equal(matchesChord('mod+k', ctrlK, true), false)
  equal(matchesChord('mod+k', cmdK, false), false)
  equal(matchesChord('mod+k', { ...ctrlK, shiftKey: true }, false), false)
  equal(matchesChord('mod+shift+k', { ...ctrlK, key: 'K', shiftKey: true }, false), true)
  equal(matchesChord('mod+alt+b', { ...cmdK, key: '∫', code: 'KeyB', altKey: true }, true), true)
})
