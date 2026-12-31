import { readFile, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import {
  Context,
  default_app_settings,
  initSync,
  parse_wasm,
} from '../rust/kcl-wasm-lib/pkg/kcl_wasm_lib.js'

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
export async function convertWarehouse(source) {
  const { schedule, structure } = await evaluateKcl(source)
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

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  for (const [source, target] of [
    ['main', 'building'],
    ['station', 'pallet'],
  ]) {
    const model = await convertWarehouse(
      await readFile(new URL(`cad/${source}.kcl`, warehouse), 'utf8')
    )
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
