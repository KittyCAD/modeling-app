// Probe the production field shader alongside the two progressive mesh extractors.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { measureField } from './field-probes.mjs'

const stock = {
  op: 'base',
  origin: [0, 0, 0],
  x: [1, 0, 0],
  y: [0, 1, 0],
  normal: [0, 0, 1],
  length: 5,
  curves: [
    ['line', [-5, -5], [5, -5]],
    ['line', [5, -5], [5, 5]],
    ['line', [5, 5], [-5, 5]],
    ['line', [-5, 5], [-5, -5]],
  ],
}
const bore = {
  ...stock,
  op: 'subtract',
  origin: [0, 0, -0.1],
  length: 5.2,
  curves: [['circle', [0, 0], 1.2]],
}
const cone = {
  op: 'subtractRevolve',
  origin: [0, 0, 0],
  axis: [0, 0, 1],
  curves: [
    ['line', [0, 3.35], [1.1, 3.35]],
    ['line', [1.1, 3.35], [2.85, 5.1]],
    ['line', [2.85, 5.1], [0, 5.1]],
  ],
}
const synthetic = {
  version: 1,
  revision: 1,
  body: 'countersink-control',
  bounds: [
    [-5, -5, 0],
    [5, 5, 5],
  ],
  nodes: [stock, bore, cone],
}

function close(observed, expected, tolerance, description) {
  assert.ok(
    Number.isFinite(observed) && Math.abs(observed - expected) <= tolerance,
    `${description}: ${observed} vs ${expected}`
  )
}

async function verifySynthetic() {
  const points = [
    [1.2, 0, 2, 0], // Sharp cylinder below the conical cutter.
    [1.75, 0, 4, 0], // Cone section, radius h - 2.25.
    [1.55, 0, 4, 0], // Cleared by the cone but outside the primary bore.
    [1.95, 0, 4, 0], // Retained stock near the cone.
    [0, 0, 4, 0], // Axis must stay clear of phantom surfaces.
    [1.8, 0, 8, 1], // The first hit is the sloped countersink wall.
    [3.5, 0, 8, 1], // The first hit is the top face outside the mouth.
    [0, 0, 8, 1], // The bore is open.
  ]
  const measured = await measureField(synthetic, points, { meshResolution: 88 })
  for (const values of [measured.field, measured.cpu]) {
    close(values[0], 0, 1e-5, 'Cylinder radius')
    close(values[1], 0, 1e-5, 'Cone radius')
    assert.ok(values[2] > 0.1 && values[3] < -0.1 && values[4] > 0.5)
  }
  close(measured.field[5], 4.05, 0.002, 'Ray to cone')
  close(measured.field[6], 5, 0.002, 'Ray to top')
  assert.equal(measured.field[7], -10000)
  for (const [mode, hits] of Object.entries(measured.mesh)) {
    close(hits[5], 4.05, 0.05, `${mode} mesh cone`)
    close(hits[6], 5, 0.03, `${mode} mesh top`)
    assert.equal(hits[7], null)
  }
  return measured
}

async function verifyActual(snapshot) {
  const stockBodies = snapshot.bodies ?? [snapshot]
  const prototypes = new Map((snapshot.prototypes ?? []).map((p) => [p.id, p]))
  const results = []
  for (const body of stockBodies) {
    const shape = prototypes.get(body.prototype) ?? body
    const tools = shape.nodes.filter((node) => node.op === 'subtractRevolve')
    if (!tools.length) continue
    assert.equal(tools.length, 1)
    const [tool] = tools
    const [slope] = tool.curves.filter(
      ([, a, b]) => a[0] > 0 && b[0] > 0 && a[1] !== b[1]
    )
    assert.ok(slope, 'Missing tapered meridian side')
    const [, a, b] = slope
    const h = -0.75 // Stock bracket section relative to the mouth (see native oracle).
    assert.ok(h > Math.min(a[1], b[1]) && h < Math.max(a[1], b[1]))
    const r = a[0] + ((b[0] - a[0]) * (h - a[1])) / (b[1] - a[1])
    close(r, 2.54375, 1e-6, 'Native countersink section radius')
    const radial = [0, 1, 0] // Perpendicular to the cooler bracket's axis.
    close(tool.axis[1], 0, 1e-6, 'Axis perpendicular to Y')
    const points = [r - 0.18, r, r + 0.18, 0].map((radius) => [
      ...tool.origin.map((v, i) => v + h * tool.axis[i] + radius * radial[i]),
      0,
    ])
    const [rayX, rayY, coneZ] = points[1]
    points.push([rayX, rayY, coneZ + 2, 1])
    const measured = await measureField(snapshot, points, {
      bodyId: body.body,
      meshResolution: 88,
    })
    for (const values of [measured.field, measured.cpu]) {
      close(values[1], 0, 1e-4, 'Native conical boundary')
      assert.ok(values[0] > 0.09 && values[2] < -0.09 && values[3] > 0.6)
    }
    close(measured.field[4], coneZ, 0.002, 'Ray to native conical boundary')
    for (const [mode, hits] of Object.entries(measured.mesh)) {
      close(hits[4], coneZ, 0.18, `${mode} mesh native conical boundary`)
    }
    results.push({
      owner: body.body,
      transform: body.transform,
      points,
      ...measured,
    })
  }
  assert.ok(results.length > 0, 'No countersinks found in the Engine packet')
  return results
}

const [path] = process.argv.slice(2)
console.log(
  JSON.stringify(
    path
      ? await verifyActual(JSON.parse(await readFile(path, 'utf8')))
      : await verifySynthetic(),
    null,
    2
  )
)
