// Run from modeling-app with the Engine SDK environment loaded. Uses the same
// KCL files as /demo, including the editable substitutions in gallery.mjs.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { gallery } from './gallery.mjs'

const engine = path.resolve('../engine')
const runner = path.resolve(
  process.argv[2] ?? '../engine/target/release/examples/implicit'
)
fs.accessSync(runner, fs.constants.X_OK)
const files = new Map(gallery())
function imports(file) {
  return [...files.get(file).matchAll(/^import .*?"([^"]+\.kcl)"/gm)].map(
    ([, name]) => path.posix.join(path.posix.dirname(file), name)
  )
}
const parts = new Set([...files.keys()].flatMap(imports))

function counts(buffer) {
  const glb = JSON.parse(
    buffer.toString('utf8', 20, 20 + buffer.readUInt32LE(12))
  )
  const brep = glb.extensions.KITTYCAD_boundary_representation
  const faces = new Set()
  const edges = new Map()
  let scoped = 0
  for (const mesh of glb.meshes) {
    let hasFace = false
    for (const primitive of mesh.primitives) {
      const face = brep.faces?.[primitive.extras?.KITTYCAD?.faceIndex]
      const id = face?.extras?.KITTYCAD?.uuid
      if (!id) {
        continue
      }
      hasFace = true
      faces.add(id)
      for (const [loop] of face.loops ?? []) {
        for (const [index] of brep.loops[loop].edges ?? []) {
          if (!edges.has(index)) {
            edges.set(index, new Set())
          }
          edges.get(index).add(id)
        }
      }
    }
    if (hasFace) {
      scoped++
    }
  }
  // Same uniqueness rule as getImplicitBodyEdges. This counts candidate
  // references only. The browser still needs to decode, install and pick them.
  const pairs = new Map()
  for (const ids of edges.values()) {
    if (ids.size === 2) {
      const key = [...ids].sort().join('/')
      pairs.set(key, (pairs.get(key) ?? 0) + 1)
    }
  }
  return {
    proxies: glb.meshes.length,
    withFaces: scoped,
    faces: faces.size,
    uniqueEdges: [...pairs.values()].filter((n) => n === 1).length,
  }
}

function replay(entry) {
  const root = fs.mkdtempSync(path.join(output, 'case-'))
  const sources = new Map()
  function stage(file, name) {
    if (sources.has(name)) {
      return
    }
    sources.set(name, files.get(file))
    for (const part of imports(file)) {
      stage(part, path.basename(part))
    }
  }
  stage(entry, 'main.kcl')
  for (const [file, source] of sources) {
    fs.writeFileSync(path.join(root, file), source)
  }
  const job = path.join(root, 'job.json')
  const result = path.join(root, 'result.json')
  fs.writeFileSync(
    job,
    JSON.stringify({
      root,
      files: [...sources.keys()],
      output: result,
      mode: 'implicit',
      runs: 0,
      evidence: false,
      partial_selection_snapshot: true,
    })
  )
  try {
    execFileSync(runner, ['--compat-job', job], {
      cwd: engine,
      timeout: 30000,
      stdio: 'pipe',
    })
  } catch (error) {
    if (
      error.stderr
        ?.toString()
        .includes('no implicit selection bodies could be exported')
    ) {
      return { status: 'unsupported' }
    }
    throw error
  }
  const report = JSON.parse(fs.readFileSync(result, 'utf8'))
  if (report.status !== 'solid' || report.native_constructions !== 0) {
    throw Error(`Expected a pure implicit solid for ${entry}`)
  }
  return {
    bodies: report.field_bodies.length,
    ...counts(fs.readFileSync(path.join(root, 'selection.glb'))),
  }
}

fs.mkdirSync('target', { recursive: true })
const output = fs.mkdtempSync(path.resolve('target/gallery-coverage-'))
try {
  const rows = [...files.keys()]
    .filter((file) => !parts.has(file))
    .map((file) => ({ file, ...replay(file) }))
  console.table(rows)
  const both = rows.filter((row) => row.faces && row.uniqueEdges).length
  const any = rows.filter((row) => row.faces).length
  console.log(
    rows.length,
    'entries,',
    any,
    'with face IDs,',
    both,
    'with both faces and unique edge pairs'
  )
} finally {
  fs.rmSync(output, { recursive: true, force: true })
}
