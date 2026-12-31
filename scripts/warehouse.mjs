import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Box3, Euler, Matrix4, Vector3 } from 'three'
import { runnerImport } from 'vite'
import { compileWorld } from '../src/lib/playground/worldCompiler.ts'
import { warehouseExample, warehouseSeed } from './playground-examples.mjs'
import { playgroundPages } from './playground-pages.mjs'
import { warehouseDrawings } from './warehouse-drawings.mjs'
import { warehouseIfc } from './warehouse-ifc.mjs'

export { warehouseSeed }

async function repository(project, seed) {
  const { module } = await runnerImport('./src/lib/playground/worldSource.ts', {
    configFile: false,
  })
  const root = await realpath(project)
  return module.openWorldSource(
    join(root, '.zoo', 'playground', 'world.git'),
    seed,
    join(root, 'play')
  )
}

async function lstatIfPresent(path) {
  try {
    return await lstat(path)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}

export async function createWarehouse(project) {
  const { game, files } = await warehouseExample()
  compileWorld(game)
  const parent = dirname(project)
  await mkdir(parent, { recursive: true })
  // All project files, including the first game commit, appear together.
  const temp = await mkdtemp(join(parent, '.warehouse-'))
  try {
    for (const [name, content] of Object.entries(files)) {
      const file = join(temp, name)
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file, content)
    }
    await repository(temp, game)
    if (await lstatIfPresent(project)) {
      throw new Error(`Use a new project folder. ${project} already exists.`)
    }
    await rename(temp, project)
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 3 })
  }
}

async function currentWarehouse(project) {
  const repoPath = join(project, '.zoo', 'playground', 'world.git')
  for (const folder of [
    project,
    join(project, '.zoo'),
    dirname(repoPath),
    repoPath,
  ]) {
    const entry = await lstatIfPresent(folder)
    if (!entry) break
    if (!entry.isDirectory()) {
      throw new Error('Expected a local warehouse project')
    }
  }
  const main = join(project, 'main.kcl')
  const play = join(project, 'play')
  const history = await lstatIfPresent(join(repoPath, 'refs', 'heads', 'main'))
  const source =
    (await lstatIfPresent(play))?.isDirectory() &&
    (await lstatIfPresent(join(play, 'game.ts')))?.isFile() &&
    (await lstatIfPresent(join(play, 'building.json')))?.isFile()
  if (
    !(await lstatIfPresent(main))?.isFile() ||
    (!history?.isFile() && !source)
  ) {
    throw new Error('Missing warehouse source or Play history')
  }
  const repo = await repository(project, {})
  const before = await repo.head()
  if (!before.files['building.json']) {
    throw new Error('This game has no building schedule.')
  }
  return { repo, before, main }
}

export async function rebuild(project) {
  const { repo, before, main } = await currentWarehouse(project)
  const { convertHub } = await import('./warehouse-cad.mjs')
  const { building, layout } = await convertHub(await readFile(main, 'utf8'))
  const prior = JSON.parse(before.files['layout.json'])
  for (const [id, families] of Object.entries(prior.placements)) {
    const bay = layout.bays.find((item) => item.id === id)
    if (!bay) {
      throw new Error(
        `Clear the placement in ${id.toUpperCase()} before removing that station.`
      )
    }
    checkEnvelope(bay, families)
    layout.placements[id] = families
  }
  const next = {
    ...before.files,
    'building.json': `${JSON.stringify(building)}\n`,
    'layout.json': `${JSON.stringify(layout, null, 2)}\n`,
  }
  compileWorld(next)
  const design = {
    ...warehouseDrawings(building, layout),
    'design/warehouse.ifc': warehouseIfc(building),
  }
  // Shrinking a row retires a link, never the user's underlying ZDS folder.
  const projects = join(project, 'projects')
  await localFolder(projects)
  const station = await readFile(
    new URL('../src/lib/playground/warehouse/cad/station.kcl', import.meta.url),
    'utf8'
  )
  for (const { id } of layout.bays) {
    const folder = join(projects, id)
    await localFolder(folder)
    const file = join(folder, 'main.kcl')
    try {
      await writeFile(file, station, { flag: 'wx' })
    } catch (error) {
      if (error.code !== 'EEXIST' || !(await lstat(file)).isFile()) throw error
    }
  }
  const root = join(project, 'design')
  await localFolder(root)
  const revision = await repo.commit(
    next,
    'Update warehouse from main.kcl',
    before.version
  )
  // Leave issued sheets (including annotations) untouched. An unchanged
  // schedule can be rebuilt again without creating extra revisions.
  const destination = join(root, `play-v${revision.version}`)
  await localFolder(destination)
  for (const [name, content] of Object.entries(design)) {
    const file = join(destination, basename(name))
    try {
      await writeFile(file, content, { flag: 'wx' })
    } catch (error) {
      if (
        error.code !== 'EEXIST' ||
        revision.version !== before.version ||
        !(await lstat(file)).isFile()
      )
        throw error
    }
  }
  return revision
}

async function localFolder(folder) {
  try {
    await mkdir(folder)
  } catch (error) {
    if (error.code !== 'EEXIST' || !(await lstat(folder)).isDirectory())
      throw error
  }
}

// A conservative visual fit check for this game. Leave a landing strip
// at either end of the bay and stay below suspended fixtures.
export function checkEnvelope(bay, families) {
  const bounds = new Box3()
  const matrix = new Matrix4()
  const deg = Math.PI / 180
  const cube = new Box3(
    new Vector3(-0.5, -0.5, -0.5),
    new Vector3(0.5, 0.5, 0.5)
  )
  for (const family of families) {
    for (const [x, y, z, w, d, h, rx, ry, rz] of family.elements) {
      matrix.makeRotationFromEuler(new Euler(rx * deg, ry * deg, rz * deg))
      matrix.scale(new Vector3(w, d, h)).setPosition(x, y, z)
      bounds.union(cube.clone().applyMatrix4(matrix))
    }
  }
  const limit = new Vector3(bay.width / 2 - 0.5, bay.depth / 2 - 1.5, 5.5)
  if (
    bounds.isEmpty() ||
    Math.abs(bounds.min.z) > 0.00001 ||
    !new Box3(new Vector3(-limit.x, -limit.y, -0.00001), limit).containsBox(
      bounds
    )
  ) {
    throw new Error(
      'Centre the model on the floor within ' +
        limit.x * 2 +
        ' × ' +
        limit.y * 2 +
        ' × 5.5 m.'
    )
  }
}

export async function place(project, station, remove = false) {
  if (!/^[am]0[1-8]$/.test(station)) {
    throw new Error('Choose a manufacturing or assembly bay')
  }
  const { repo, before } = await currentWarehouse(project)
  const layout = JSON.parse(before.files['layout.json'])
  const bay = layout.bays.find((b) => b.id === station)
  if (!bay) {
    throw new Error('Unknown bay')
  }
  if (remove) {
    delete layout.placements[station]
  } else {
    const projects = join(project, 'projects')
    const folder = join(projects, station)
    const file = join(folder, 'main.kcl')
    if (
      !(await lstat(projects)).isDirectory() ||
      !(await lstat(folder)).isDirectory() ||
      !(await lstat(file)).isFile()
    ) {
      throw new Error('Use a local station project')
    }
    const { convertWarehouse } = await import('./warehouse-cad.mjs')
    const { families } = await convertWarehouse(await readFile(file, 'utf8'))
    checkEnvelope(bay, families)
    layout.placements[station] = families
  }
  const files = {
    ...before.files,
    'layout.json': `${JSON.stringify(layout, null, 2)}\n`,
  }
  compileWorld(files)
  return repo.commit(
    files,
    (remove ? 'Clear ' : 'Place KCL model in ') + station.toUpperCase(),
    before.version
  )
}

// Exercise the same opaque frame and compiled modules without a desktop account.
async function preview() {
  const files = await warehouseSeed()
  const name = 'Warehouse 01'
  const html = await readFile('build/playground/playground.html', 'utf8')
  const world = playgroundPages(html)['world.html']
  const data = JSON.stringify({
    type: 'start-world',
    script: compileWorld(files),
    projectName: name,
    saved: '[]',
    boot: true,
  })
  await mkdir('build/warehouse', { recursive: true })
  await writeFile(
    'build/warehouse/index.html',
    `<!DOCTYPE html>
<meta charset="utf-8"><title>${name}</title>
<style>body{margin:0;background:#102435}iframe{width:100vw;height:100dvh;border:0;display:block}output{position:fixed;bottom:12px;left:12px;background:#102435;color:white;padding:8px 12px;border-radius:6px;font:13px system-ui;pointer-events:none}output:empty{display:none}</style>
<iframe title="${name}" sandbox="allow-scripts allow-pointer-lock"></iframe><output></output>
<script>
const frame=document.querySelector('iframe'), note=document.querySelector('output')
const {port1,port2}=new MessageChannel()
const start=${data.replaceAll('<', '\\u003c')}
const key='zoo.warehouse.preview'
try { start.saved=localStorage.getItem(key) ?? start.saved } catch {}
let timer
port1.onmessage=({data})=>{
  if(data.type==='ready')port1.postMessage({type:'focus'})
  if(data.type==='fault')note.textContent=data.value
  if(data.type==='saved' && typeof data.value==='string' && data.value.length<8000){
    try { localStorage.setItem(key,data.value) } catch { note.textContent='Could not save preview changes.' }
  }
  if(data.type==='inspectBench'||data.type==='chat'){
    clearTimeout(timer)
    note.textContent='Open ${name} in Zoo Design Studio for KCL projects and chat.'
    timer=setTimeout(()=>note.textContent='',4000)
  }
}
frame.onload=()=>frame.contentWindow.postMessage(start,'*',[port2])
frame.srcdoc=${JSON.stringify(world).replaceAll('<', '\\u003c')}
</script>`
  )
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const [, , action, path, station] = process.argv
  if (action === 'preview') {
    await preview()
  } else if (action === 'ifc' && path && station) {
    const { before } = await currentWarehouse(resolve(path))
    await writeFile(
      resolve(station),
      warehouseIfc(JSON.parse(before.files['building.json'])),
      { flag: 'wx' }
    )
  } else if (path && action === 'create') {
    await createWarehouse(resolve(path))
    console.log(`Created ${resolve(path)}`)
  } else if (path && ['rebuild', 'place', 'clear'].includes(action)) {
    const snapshot =
      action === 'rebuild'
        ? await rebuild(resolve(path))
        : await place(resolve(path), station?.toLowerCase(), action === 'clear')
    console.log(`${basename(path)} v${snapshot.version}`)
  } else {
    throw new Error(
      'Use create <new project path>, rebuild <project path>, place/clear <project path> <bay>, ifc <project path> <new IFC path> or preview.'
    )
  }
}
