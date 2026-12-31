import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

// The game imports a sandbox library. Never ship a second rig in a project.
export function worldSource(source) {
  return source
    .replaceAll('@src/lib/playground/standalone/hubKeeper', '@zoo/keeper')
    .replaceAll('@src/lib/playground/', './')
    .replaceAll('@src/lib/utils', './utils')
}

// Every writable project can start independently, without the sample game's API.
export async function projectSeed() {
  const files = {}
  for (const file of ['game.ts', 'game.css', 'README.md']) {
    files[file] = await readFile(
      join('src', 'lib', 'playground', 'standalone', 'starter', file),
      'utf8'
    )
  }
  return files
}

// Pinewater is the standalone player's default example.
export async function worldSeed() {
  const src = 'src/lib/playground'
  const read = (name) => readFile(join(src, name), 'utf8')
  const files = {}
  for (const name of [
    'scene',
    'gate',
    'pixels',
    'world',
    'lookControls',
    'route',
    'keeper',
    'grove',
    'jump',
    'lake',
    'buildings',
    'workbench',
    'bench',
    'benchWheel',
    'workshop',
    'workshopInterior',
    'workshopStorage',
    'workshopSurfaces',
    'workshopTools',
    'workshopProject',
    'macroKeyboard',
    'solderingIron',
    'toys',
    'requests',
    'agentProtocol',
    'bridge',
  ]) {
    files[`${name}.ts`] = worldSource(await read(`${name}.ts`))
  }
  files['benchWheel.css'] = await read('benchWheel.css')
  for (const file of ['game.ts', 'game.css', 'interface.css', 'play.json']) {
    files[file] = (await read(`standalone/${file}`)).replaceAll(
      '@src/lib/playground/',
      './'
    )
  }
  files['README.md'] = await read('standalone/world-guide.md')
  for (const file of [
    'game.ts',
    'game.css',
    'moon.ts',
    'play.json',
    'pixels.ts',
    'README.md',
  ]) {
    files[`portals/moonvale/${file}`] = await readFile(
      join('scripts', 'playground', 'moonvale', file),
      'utf8'
    )
  }
  files['utils.ts'] =
    'export const isArray = Array.isArray\nexport const isRecord = (x: unknown): x is Record<string,unknown> => !!x && typeof x === "object" && !isArray(x)\n'
  return files
}
