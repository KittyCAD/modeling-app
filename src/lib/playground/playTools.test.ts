import { pinewaterTools, playTools } from '@src/lib/playground/playTools'
import { placeLabel, places, type Place } from '@src/lib/playground/world'
import { expect, it } from 'vitest'

it('allows named sibling Play projects without accepting paths or Windows devices', () => {
  const unsafe = [
    '../Other',
    'C:\\Games',
    '/Users',
    '.zoo',
    'LPT1',
    'con.txt',
    'Other.',
    'Other ',
    'A/B',
    'A\\B',
    'A:stream',
    'foo\nbar',
  ]
  const entries = Object.fromEntries(
    unsafe.map((project, i) => ['bad' + i, { project }])
  )
  const manifest = { 'play.json': '{"objects":true}' }
  expect(
    playTools({
      ...manifest,
      'portals.json': JSON.stringify({
        ...entries,
        t01: { label: 'Lake', project: 'Pinewater Lake' },
        t02: { project: 'Étage (2)' },
        t03: { destination: 'welding' },
        '../bad': { project: 'Foundry' },
      }),
    })
  ).toEqual({
    objects: true,
    portalProjects: { t01: 'Pinewater Lake', t02: 'Étage (2)' },
  })
  expect(playTools({ ...manifest, 'portals.json': '!' })).toEqual({
    objects: true,
  })
})

it('only provides the lake menus to saved lake games or explicit manifests', () => {
  const lake = {
    'game.ts': 'openScene()',
    'workbench.ts': 'bench',
    'world.ts': 'places',
  }
  expect(playTools(lake)).toEqual(pinewaterTools)
  expect(pinewaterTools.travel).toEqual(
    (Object.keys(places) as Place[]).map((id) => ({
      id,
      label: placeLabel(id),
    }))
  )
  expect(playTools({ ...lake, 'game.ts': 'playground.ready()' })).toEqual({})
  expect(playTools({ ...lake, 'play.json': '{}' })).toEqual({})
})

it('uses only valid game menu labels and ids, with no default objects or travel', () => {
  expect(playTools({ 'play.json': 'oops' })).toEqual({})
  expect(
    playTools({
      'play.json': JSON.stringify({
        objects: 'false',
        controls: ['J to jump', null, []],
        travel: [
          null,
          { id: '', label: 'Empty' },
          { id: 'start', label: 'Begin' },
          { id: 'start', label: 'Home' },
        ],
      }),
    })
  ).toEqual({
    controls: ['J to jump'],
    travel: [{ id: 'start', label: 'Home' }],
  })
})
