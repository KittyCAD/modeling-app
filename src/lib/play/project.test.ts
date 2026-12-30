import { expect, it, onTestFinished, vi } from 'vitest'
import { Registry } from 'plankton'
import { areaChoices } from '@src/lib/workspaces/matching'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import play from '@src/lib/play/registry'
import { gameFile, gameModel, parseGame } from '@src/lib/play/project'

vi.mock('@src/lib/fs-zds', async () => ({
  default: (await import('node:path')).posix,
}))

const file = (name: string) => ({
  name,
  path: '/project/' + name,
  children: null,
})

it('contributes one Play choice for the project, even without an active KCL editor', async () => {
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  await registry.configure([play])
  const areas = registry.get(workspaceAreasFacet)
  expect(areaChoices(areas, 'project', []).choices).toEqual([
    expect.objectContaining({
      id: 'play.game',
      label: 'Play',
      scope: 'project',
    }),
  ])
  expect(
    areaChoices(areas, 'project', [{ id: 'kcl.modeling' }]).choices
  ).toEqual(areas)
  expect(areaChoices(areas, 'global', []).choices).toEqual([])
  await registry.configure([])
  expect(registry.get(workspaceAreasFacet)).toEqual([])
})

it('selects one root game, preferring game.js regardless of directory order', () => {
  const js = file('game.js')
  const json = file('game.json')
  expect(gameFile([json, js])).toBe('game.js')
  expect(gameFile([js, json])).toBe('game.js')
  expect(gameFile([json])).toBe('game.json')
  expect(
    gameFile([{ ...js, children: [json] }, file('main.kcl')])
  ).toBeUndefined()
})

it('uses the project KCL entrypoint even when a script is the default editor', () => {
  const contents = {
    path: '/project',
    name: 'project',
    children: ['main.kcl', 'car.kcl', 'game.js'].map(file),
  }
  const model = (defaultFile?: string) =>
    gameModel({
      contents,
      metadata: { title: 'Rally', readWriteAccess: true, defaultFile },
    })
  expect(model()).toBe('/project/main.kcl')
  expect(model('game.js')).toBe('/project/main.kcl')
  expect(model('car.kcl')).toBe('/project/car.kcl')
})

it('loads scripts and original courses through Play, with no default race', () => {
  const script = { kind: 'script', code: 'plain' }
  expect(parseGame('game.js', 'plain')).toEqual(script)
  expect(parseGame('game.json', '{"script":"plain"}')).toEqual(script)
  const track = { title: 'Slalom', rows: ['.*.'] }
  expect(parseGame('game.json', JSON.stringify(track))).toEqual({
    kind: 'rally',
    track,
  })
  expect(
    parseGame('game.json', JSON.stringify({ ...track, script: 'plain' }))
  ).toEqual(script)
  for (const text of ['{', '{}', '{"title":"test"}', '{"rows":[]}']) {
    expect(parseGame('game.json', text)).toBeInstanceOf(Error)
  }
})
