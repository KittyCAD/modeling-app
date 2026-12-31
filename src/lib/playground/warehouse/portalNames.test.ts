import {
  loadPortalNames,
  renamePortal,
} from '@src/lib/playground/warehouse/portalNames'
import { portals } from '@src/lib/playground/warehouse/site'
import { afterEach, expect, it } from 'vitest'

const slot = 'zoo.playground.v1:preview'
afterEach(() => localStorage.removeItem(slot))

it('keeps personal names on the same IDs across reloads and resets one to the building default', () => {
  const pads = structuredClone(portals)
  renamePortal(pads, pads[0], '  CNC shop  ')
  renamePortal(pads, pads[2], 'Line 5')
  const reloaded = structuredClone(portals).reverse()
  loadPortalNames(reloaded)
  expect(reloaded.map((pad) => pad.label)).toEqual([
    'Line 5',
    'Portal 2',
    'CNC shop',
  ])
  renamePortal(reloaded, reloaded[2], ' ')
  const reset = structuredClone(portals)
  loadPortalNames(reset)
  expect(reset.map((pad) => pad.label)).toEqual([
    'Portal 1',
    'Portal 2',
    'Line 5',
  ])
})

it('opens with the original names if the sandbox data is absent or invalid', () => {
  const pads = structuredClone(portals)
  for (const value of ['[]', 'invalid', '{"portalNames":{"t01":42}}']) {
    localStorage.setItem(slot, value)
    loadPortalNames(pads)
    expect(pads).toEqual(portals)
  }
})
