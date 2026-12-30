import { effect } from '@preact/signals-core'
import type { DraftPart } from '@src/lib/manufacturing/draft'
import { createKeptModels } from '@src/lib/manufacturing/keptModels'
import { expect, it } from 'vitest'

it('shares a keep decision with mounted and remounted views of the draft', () => {
  const kept = createKeptModels()
  const submitted: readonly DraftPart[] = []
  const seen: boolean[] = []
  const observe = () =>
    effect(() => {
      seen.push(kept.has(submitted, 'pin.kcl', 'v2'))
    })

  const unmount = observe()
  kept.keep(submitted, 'pin.kcl', 'v2')
  unmount()
  const unmountAgain = observe()
  unmountAgain()

  expect(seen).toEqual([false, true, true])
  expect(kept.has([...submitted], 'pin.kcl', 'v2')).toBe(false)
})

it('requires a new decision for each entry and newer saved version', () => {
  const kept = createKeptModels()
  const submitted: readonly DraftPart[] = []
  kept.keep(submitted, 'pin.kcl', 'v2')
  expect(kept.has(submitted, 'plate.kcl', 'v2')).toBe(false)
  expect(kept.has(submitted, 'pin.kcl', 'v3')).toBe(false)

  kept.keep(submitted, 'plate.kcl', 'v2')
  kept.keep(submitted, 'pin.kcl', 'v3')
  expect(kept.has(submitted, 'pin.kcl', 'v3')).toBe(true)
  expect(kept.has(submitted, 'pin.kcl', 'v2')).toBe(false)
  expect(kept.has(submitted, 'plate.kcl', 'v2')).toBe(true)
})
