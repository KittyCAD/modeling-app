import { pinewaterTools, playTools } from '@src/lib/playground/playTools'
import { placeLabel, places, type Place } from '@src/lib/playground/world'
import { expect, it } from 'vitest'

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
