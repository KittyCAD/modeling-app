import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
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
import { warehouseIfc } from './warehouse-ifc.mjs'

export { warehouseSeed }

async function repository(project, seed) {
  const { module } = await runnerImport('./src/lib/playground/worldRepo.ts', {
    configFile: false,
  })
  return module.openWorldRepo(
    join(project, '.zoo', 'playground', 'world.git'),
    seed
  )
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
    if (
      await lstat(project).catch((error) => {
        if (error.code !== 'ENOENT') {
          throw error
        }
      })
    ) {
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
    if (!(await lstat(folder)).isDirectory()) {
      throw new Error('Expected a local warehouse project')
    }
  }
  const main = join(project, 'main.kcl')
  if (
    !(await lstat(main)).isFile() ||
    !(await lstat(join(repoPath, 'refs', 'heads', 'main'))).isFile()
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
  const { convertWarehouse } = await import('./warehouse-cad.mjs')
  const building = await convertWarehouse(await readFile(main, 'utf8'))
  const next = {
    ...before.files,
    'building.json': `${JSON.stringify(building)}\n`,
  }
  compileWorld(next)
  return repo.commit(next, 'Update warehouse from main.kcl', before.version)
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
  if (!/^[am]0[1-6]$/.test(station)) {
    throw new Error('Choose a machining or assembly bay')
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
  const html = await readFile('build/playground/playground.html', 'utf8')
  const world = playgroundPages(html)['world.html']
  const data = JSON.stringify({
    type: 'start-world',
    script: compileWorld(files),
    projectName: 'Warehouse 01',
    saved: '[]',
    boot: true,
  })
  await mkdir('build/warehouse', { recursive: true })
  await writeFile(
    'build/warehouse/index.html',
    `<!DOCTYPE html>
<meta charset="utf-8"><title>Warehouse 01</title>
<style>body{margin:0;background:#102435}iframe{width:100vw;height:100dvh;border:0;display:block}output{position:fixed;bottom:12px;left:12px;background:#102435;color:white;padding:8px 12px;border-radius:6px;font:13px system-ui;pointer-events:none}output:empty{display:none}</style>
<iframe title="Warehouse 01" sandbox="allow-scripts allow-pointer-lock"></iframe><output></output>
<script>
const frame=document.querySelector('iframe'), note=document.querySelector('output')
const {port1,port2}=new MessageChannel()
let timer
port1.onmessage=({data})=>{
  if(data.type==='ready')frame.focus()
  if(data.type==='fault')note.textContent=data.value
  if(data.type==='inspectBench'||data.type==='chat'){
    clearTimeout(timer)
    note.textContent='Open Warehouse 01 in Zoo Design Studio for KCL projects and chat.'
    timer=setTimeout(()=>note.textContent='',4000)
  }
}
frame.onload=()=>frame.contentWindow.postMessage(${data.replaceAll('<', '\\u003c')},'*',[port2])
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
