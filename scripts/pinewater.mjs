import { readFile } from 'node:fs/promises'

const sample = new URL('./playground/pinewater/', import.meta.url)
const shared = new URL('../src/lib/playground/', import.meta.url)
const moonvale = new URL('./playground/moonvale/', import.meta.url)

// Package only the game sources. Each destination starts from its own playable
// snapshot, independent of installed projects and the parent's older templates.
export async function pinewaterSeed() {
  const files = {}
  for (const name of [
    'README.md',
    'agentProtocol.ts',
    'alpine.ts',
    'bank.ts',
    'bluewing.ts',
    'bridge.ts',
    'buildings.ts',
    'canoe.ts',
    'encounter.ts',
    'field.ts',
    'forest.ts',
    'game.ts',
    'gate.ts',
    'grove.ts',
    'homestead.ts',
    'keeper.ts',
    'lake.ts',
    'live/fishing.ts',
    'live/flock.json',
    'live/flock.ts',
    'live/hearth.json',
    'live/hearth.ts',
    'live/rallyGate.ts',
    'live/soundscape.ts',
    'lodge.ts',
    'lookControls.ts',
    'pier.ts',
    'play.json',
    'rangerAtlas.json',
    'rangerCloth.ts',
    'rangerFace.ts',
    'rangerGear.ts',
    'rangerHair.ts',
    'rangerMotion.ts',
    'rangerPatterns.ts',
    'rangerPoses.ts',
    'rangerShape.ts',
    'scene.ts',
    'stands.json',
    'surfaces.ts',
    'treeSurvey.ts',
    'understory.ts',
    'utils.ts',
    'weave.ts',
    'workbench.ts',
    'workshopProject.ts',
    'world.ts',
    'portals/pocket-rally/README.md',
    'portals/pocket-rally/car.ts',
    'portals/pocket-rally/game.css',
    'portals/pocket-rally/game.json',
    'portals/pocket-rally/game.ts',
    'portals/pocket-rally/play.json',
    'portals/pocket-rally/race.ts',
    'portals/pocket-rally/road.ts',
  ]) {
    files[name] = await readFile(new URL(name, sample), 'utf8')
  }
  for (const name of [
    'bench.ts',
    'jump.ts',
    'macroKeyboard.ts',
    'requests.ts',
    'route.ts',
    'solderingIron.ts',
    'toys.ts',
    'workshop.ts',
  ]) {
    files[name] = (await readFile(new URL(name, shared), 'utf8'))
      .replaceAll('@src/lib/playground/', './')
      .replaceAll('@src/lib/utils', './utils')
  }
  for (const name of ['game.css', 'interface.css']) {
    files[name] = await readFile(new URL('standalone/' + name, shared), 'utf8')
  }
  for (const name of [
    'README.md',
    'game.ts',
    'game.css',
    'moon.ts',
    'pixels.ts',
  ]) {
    files['portals/moonvale/' + name] = await readFile(
      new URL(name, moonvale),
      'utf8'
    )
  }
  files['pixels.ts'] = files['portals/moonvale/pixels.ts']
  return files
}
