import { needsPlayerView } from '@src/lib/playground/referenceImages'
import { expect, it } from 'vitest'

it.each([
  'nooo there are still some lillacs right here, can u see them?',
  'Remove the lilacs I’m looking at between Moonvale and Pocket Rally.',
  'What am I looking at?',
  'Move the trees in front of me back a bit',
  'Look at my screen',
])('includes the game camera for a visual reference: %s', (prompt) => {
  expect(needsPlayerView(prompt)).toBe(true)
  expect(needsPlayerView(prompt, 6)).toBe(false)
})

it.each([
  'Improve the overall driving feel and timing in this car game.',
  'Add a new portal between Moonvale and Pocket Rally.',
  'Can you rename these files?',
  'Fix the title screen',
  'What is here? No screenshot please.',
])('skips camera work for: %s', (prompt) => {
  expect(needsPlayerView(prompt)).toBe(false)
})
