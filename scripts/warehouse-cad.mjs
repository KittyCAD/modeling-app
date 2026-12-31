import { readFile, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import {
  Context,
  default_app_settings,
  initSync,
  parse_wasm,
} from '../rust/kcl-wasm-lib/pkg/kcl_wasm_lib.js'

import { warehouseDrawings } from './warehouse-drawings.mjs'

const warehouse = new URL('../src/lib/playground/warehouse/', import.meta.url)
const wasm = new URL(
  '../rust/kcl-wasm-lib/pkg/kcl_wasm_lib_bg.wasm',
  import.meta.url
)

async function evaluateKcl(source) {
  initSync({ module: await readFile(wasm) })
  const [program, diagnostics] = parse_wasm(source)
  if (!program || diagnostics.length) {
    throw new Error(
      diagnostics.map((d) => d.message).join('\n') || 'Invalid KCL'
    )
  }
  const context = new Context({}, {})
  try {
    const result = await context.executeMock(
      JSON.stringify(program),
      null,
      JSON.stringify(default_app_settings()),
      false
    )
    if (result.issues.length) {
      throw new Error(JSON.stringify(result.issues))
    }
    return result.variables
  } catch (error) {
    if (error?.error?.details?.msg) {
      throw new Error(error.error.details.msg)
    }
    throw error
  } finally {
    context.free()
  }
}

// The same typed schedule feeds build() in ZDS and the instanced geometry
// in Play. KCL handles arithmetic, unit conversion and solid generation.
function convertMembers({ schedule, structure }) {
  if (
    !schedule?.value?.length ||
    schedule.value.length !== structure?.value?.length
  ) {
    throw new Error(
      'The warehouse needs a member schedule and matching solids.'
    )
  }
  const families = new Map()
  for (const [index, row] of schedule.value.entries()) {
    const part = row.value
    const id = part.id.value
    const material = part.finish.value.id.value
    const family = families.get(id) ?? { id, material, elements: [] }
    const [x, y, z] = part.at.value.map((n) => n.value)
    const [nx, ny] = part.grid.value.map((n) => n.value)
    const [sx, sy] = part.spacing.value.map((n) => n.value)
    const size = part.size.value.map((n) => n.value)
    const solids = structure.value[index]
    const count =
      solids.type === 'Solid'
        ? 1
        : solids.value.filter((s) => s.type === 'Solid').length
    if (
      count !== nx * ny ||
      !Number.isInteger(nx) ||
      !Number.isInteger(ny) ||
      nx < 1 ||
      ny < 1 ||
      family.material !== material ||
      !size.every((n) => n > 0)
    ) {
      throw new Error(`Invalid member, material or repeat count in ${id}`)
    }
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const box = [
          x + i * sx,
          y + j * sy,
          z,
          ...size,
          part.roll.value,
          part.pitch.value,
          0,
        ]
        family.elements.push(box.map((n) => Number(n.toFixed(6))))
      }
    }
    families.set(id, family)
  }
  return { units: 'm', families: [...families.values()] }
}

export async function convertWarehouse(source) {
  return convertMembers(await evaluateKcl(source))
}

function point(pair) {
  return pair.value.map((n) => n.value)
}

function footprint({ value }) {
  return {
    x: value.x.value,
    y: value.y.value,
    width: value.width.value,
    depth: value.depth.value,
  }
}

// Keep station IDs stable when another row grows or the dock line moves.
export async function convertHub(source) {
  const values = await evaluateKcl(source)
  const building = convertMembers(values)
  if (!values.manufacturing || !values.assembly || !values.delivery) {
    throw new Error(
      'Missing warehouse station rows. Use the parametric warehouse main.kcl to rebuild the hub.'
    )
  }
  function row(prefix, zone) {
    const bounds = footprint(zone)
    return Array.from({ length: zone.value.stations.value }, (_, i) => ({
      id: prefix + String(i + 1).padStart(2, '0'),
      ...bounds,
      x: bounds.x + i * values.spacing.value,
    }))
  }
  const layout = {
    width: values.width.value,
    depth: values.depth.value,
    bays: [
      ...row('m', values.manufacturing),
      ...row('a', values.assembly),
      ...row('d', values.delivery),
    ],
    portals: values.portalPads?.value.map((pad, i) => ({
      id: `t${String(i + 1).padStart(2, '0')}`,
      label: pad.value.label.value,
      ...footprint(pad),
    })),
    walk: values.walk.value.map(point),
    desk: point(values.desk),
    office: footprint(values.office),
    packing: footprint(values.packing),
    apronX: values.apronX.value,
    placements: {},
  }
  return { building, layout }
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const { building, layout } = await convertHub(
    await readFile(new URL('cad/main.kcl', warehouse), 'utf8')
  )
  const pallet = await convertWarehouse(
    await readFile(new URL('cad/station.kcl', warehouse), 'utf8')
  )
  await writeFile(
    new URL('layout.json', warehouse),
    `${JSON.stringify(layout, null, 2)}\n`
  )
  for (const [file, drawing] of Object.entries(
    warehouseDrawings(building, layout)
  )) {
    await writeFile(new URL(file, warehouse), drawing)
  }
  for (const [target, model] of Object.entries({ building, pallet })) {
    await writeFile(
      new URL(`${target}.json`, warehouse),
      `${JSON.stringify(model)}\n`
    )
    const total = model.families.reduce((sum, f) => sum + f.elements.length, 0)
    console.log(
      `${target}: ${total} solids in ${model.families.length} families`
    )
  }
}
