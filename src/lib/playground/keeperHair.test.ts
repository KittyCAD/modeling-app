import { expect, it } from 'vitest'
import {
  parseAppearance,
  temporaryProfile,
} from '@src/lib/playground/keeperAppearance'
import {
  directHairRequest,
  requestedHairChange,
} from '@src/lib/playground/keeperHair'

it('keeps cut and dye independent until a full reset', async () => {
  const profile = temporaryProfile()
  await profile.update(directHairRequest('ZK, give yourself a blue bob.')!)
  expect(profile.appearance.peek()).toEqual({
    hairColor: '#217dd9',
    hairStyle: 'bob',
  })
  await profile.update(directHairRequest('Wear your hair in a ponytail')!)
  expect(profile.appearance.peek()).toEqual({
    hairColor: '#217dd9',
    hairStyle: 'ponytail',
  })
  await profile.update(directHairRequest('Please dye your hair #773311!')!)
  expect(profile.appearance.peek()).toEqual({
    hairColor: '#773311',
    hairStyle: 'ponytail',
  })
  await profile.update(directHairRequest('Reset your hair')!)
  expect(profile.appearance.peek()).toEqual({})
})

it.each([
  'If I ask you to change your hair does it carry over?',
  'Don’t change your hair.',
  'Give yourself a yellow hard hat.',
  'Redesign the truck.',
])('does not apply a haircut for "%s"', (text) => {
  expect(directHairRequest(text)).toBeUndefined()
  expect(requestedHairChange(text, 'zk.hair bob')).toBeUndefined()
})

it('rejects conflicting and unrelated changes as a whole', () => {
  expect(directHairRequest('Dye your hair blue and add a lake')).toBeUndefined()
  expect(
    requestedHairChange('Change your hair', 'zk.hair bob ponytail')
  ).toBeUndefined()
  expect(
    requestedHairChange('Change your hair', 'zk.hair bob workwear')
  ).toBeUndefined()
  expect(
    parseAppearance({ hairStyle: 'bob', outfit: 'ranger' })
  ).toBeUndefined()
  expect(parseAppearance({ hairColor: '#ffff' })).toBeUndefined()
  expect(parseAppearance({ hairStyle: null })).toBeUndefined()
})
