import { readFile } from 'node:fs/promises'
import { pinewaterSeed } from './pinewater.mjs'
import { worldSource } from './playground-seed.mjs'
import { warehouseIfc } from './warehouse-ifc.mjs'

const source = new URL('../src/lib/playground/warehouse/', import.meta.url)
const text = (name) => readFile(new URL(name, source), 'utf8')
const metadata = { 'project.toml': 'default_workspace = "playground"\n' }

export async function warehouseSeed() {
  const game = {}
  for (const name of [
    'game.ts',
    'site.ts',
    'play.json',
    'README.md',
    'keeper.ts',
    'shiftGuide.ts',
    'portalNames.ts',
    'droid.ts',
    'droidLine.ts',
    'droidStations.ts',
    'environment.ts',
    'portals.json',
    'markings.ts',
    'layout.json',
    'building.json',
    'pallet.json',
  ]) {
    const content = await text(name)
    game[name] = worldSource(content.replaceAll('@src/lib/playground/warehouse/', './'))
  }
  game['lookControls.ts'] = await text('../lookControls.ts')
  game['game.css'] =
    `${await text('../standalone/game.css')}\n${await text('game.css')}`
  return game
}

// Use the checked-in schedule for both distributions so packaging works without KCL Wasm.
export async function warehouseExample() {
  const game = await warehouseSeed()
  const files = {
    ...metadata,
    'main.kcl': await text('cad/main.kcl'),
    'design/warehouse.ifc': warehouseIfc(JSON.parse(game['building.json'])),
  }
  for (const name of ['floor-plan.svg', 'foundation.svg', 'README.md']) {
    files[`design/${name}`] = await text(`design/${name}`)
  }
  const station = await text('cad/station.kcl')
  for (const { id } of JSON.parse(game['layout.json']).bays) {
    if (!/^[amd]\d{2}$/.test(id)) {
      throw new Error('Invalid warehouse bay')
    }
    files[`projects/${id}/main.kcl`] = station
  }
  return { game, files }
}

export async function playgroundExamples() {
  const thumbnail = (name) =>
    readFile(new URL(`../${name}-example.jpg`, source), 'base64')
  const warehouse = await warehouseExample()
  return {
    warehouse: {
      ...warehouse,
      thumbnail: await thumbnail('warehouse'),
    },
    pinewater: {
      game: await pinewaterSeed(),
      files: metadata,
      thumbnail: await thumbnail('pinewater'),
    },
  }
}
