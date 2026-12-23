import fs from 'node:fs'
import path from 'node:path'

const samples = 'public/kcl-samples'
const fixtures = path.join(
  process.env.ZDS_GALLERY_ENGINE_DIR ?? '../engine',
  'assets/tests/api/kcl/implicit'
)
const corpus = '../kcl-corpus/corpus/zoo-public-projects'
const read = (file) => fs.readFileSync(file, 'utf8')

function plate() {
  let source = `${
    read('tools/implicit-preview/chamfer-before.kcl').split(
      'block = extrude'
    )[0]
  }body0 = extrude(profile, length = 12)\n`
  for (let i = 0; i < 100; i++) {
    const x = (i % 10) * 8 - 36,
      y = Math.floor(i / 10) * 5 - 22.5
    source += `sk${i} = sketch(on = XY) {
  bore = circle(start = [${x + 1}, ${y}], center = [${x}, ${y}])
}
cut${i} = region(point = [${x}, ${y}], sketch = sk${i})
tool${i} = extrude(cut${i}, length = 28, symmetric = true)
body${i + 1} = subtract(body${i}, tools = tool${i})
`
  }
  return source
}

export function gallery() {
  const files = new Map()
  function assembly(dir, entry, prefix = '') {
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.kcl'))) {
      const name =
        file === 'main.kcl'
          ? entry
          : path.posix.join(path.posix.dirname(entry), prefix + file)
      const text = read(path.join(dir, file))
      files.set(
        name,
        prefix
          ? text.replace(/^(import .*?")([^"]+\.kcl)"/gm, `$1${prefix}$2"`)
          : text
      )
    }
  }
  assembly(`${samples}/artificial-heart`, '09 Heart/01-artificial-heart.kcl')
  const cooler = '10 CPU Cooler/01-cpu-cooler.kcl'
  assembly(`${samples}/cpu-cooler`, cooler, 'part-cooler-')
  // Preserve the original project and offer two restart points for a live demo.
  const finSketch = `${files.get(cooler)}sketch001 = sketch(on = faceOf(heatFins[30], face = END)) {
  circle1 = circle(start = [var 0.99mm, var 0mm], center = [var 0mm, var 0mm])
  coincident([circle1.center, ORIGIN])
  horizontal([circle1.start, ORIGIN])
}
`
  files.set('10 CPU Cooler/02-fin-sketch.kcl', finSketch)
  files.set(
    '10 CPU Cooler/03-fin-post.kcl',
    `${finSketch}\nprobe = extrude(region(point = [0, 0], sketch = sketch001), length = 5, method = NEW)\n`
  )
  const wheel = '01 Wheel/01-wheel-assembled.kcl'
  assembly(`${samples}/car-wheel-assembly`, wheel, 'part-wheel-')
  files.set(
    '01 Wheel/01-wheel-exploded.kcl',
    `${files.get(wheel)}\ntranslate(carTire, x = 100mm, global = true)\n`
  )
  assembly(
    `${samples}/pillow-block-bearing`,
    '02 Bearings/02-bearing.kcl',
    'part-bearing-'
  )
  files.set('07 Editing/08-100-holes.kcl', plate())
  for (const [name, source] of Object.entries({
    '04 Machinery/03-heart-impeller.kcl': `${samples}/artificial-heart/impeller.kcl`,
    '04 Machinery/04-gear-rack.kcl': `${samples}/gear-rack/main.kcl`,
    '04 Machinery/07-flat-impeller.kcl': `${samples}/flat-bladed-impeller/main.kcl`,
    '04 Machinery/thermal-block-insert.kcl': `${samples}/thermal-block-insert/main.kcl`,
    '05 Structures/05-lattice.kcl': `${samples}/lattice-cubic/main.kcl`,
    '05 Structures/06-shelf-grid.kcl': `${samples}/modular-shelf-grid/main.kcl`,
    '05 Structures/linear-shelf-system.kcl': `${samples}/linear-shelf-system/main.kcl`,
    '05 Structures/parametric-shelf-unit.kcl': `${samples}/parametric-shelf-unit/main.kcl`,
    '06 Furniture/bench-for-kids.kcl': `${samples}/bench-for-kids/main.kcl`,
    '06 Furniture/fun-stacker-toy.kcl': `${samples}/fun-stacker-toy/main.kcl`,
    '06 Furniture/rectangle-table.kcl': `${samples}/rectangle-table/main.kcl`,
    '06 Furniture/round-table.kcl': `${samples}/round-table/main.kcl`,
    '07 Editing/09-chamfer-start.kcl':
      'tools/implicit-preview/chamfer-before.kcl',
    '07 Editing/10-chamfer-boss.kcl':
      'tools/implicit-preview/chamfer-after.kcl',
    '07 Editing/color-cube.kcl': `${samples}/color-cube/main.kcl`,
    '07 Editing/zoo-logo.kcl': `${samples}/zoo-logo/main.kcl`,
    '08 Fillets/11-skew-cylinders.kcl': `${fixtures}/05c-skew-union.kcl`,
    '08 Fillets/12-cone-cylinder.kcl': `${fixtures}/r2-cone-cylinder.kcl`,
    '08 Fillets/13-stopped-fillet.kcl': `${fixtures}/r3-oblique-bore.kcl`,
    '08 Fillets/14-three-edge-corner.kcl': `${fixtures}/r4-corner.kcl`,
    'main.kcl': `${samples}/ball-bearing/main.kcl`,
  })) {
    files.set(name, read(source))
  }
  const gWagonDir = process.env.ZDS_GALLERY_G_WAGON_DIR
  if (gWagonDir) assembly(gWagonDir, '11 G-Wagon/01-g-wagon.kcl')
  const projects = {
    'bc85c8c8-695b-46aa-9476-299b0cb424e4': '03 Tractor/01-tractor.kcl',
    '726bac14-2a66-4269-aac3-5ee5ced836e7': '04 Machinery/field-cannon.kcl',
    'c9a16edf-4888-4cfa-94bf-c38c6993f5a6': '05 Structures/pergola.kcl',
    '6d75d454-632d-4b57-a5ae-0b54efd8f8d5': '06 Furniture/bookend.kcl',
    'ef81ff04-3673-497f-bb6f-f56f120685bd': '06 Furniture/organizer.kcl',
    '6be0f9d8-b33e-490d-9a17-e1de09d81735': '06 Furniture/ribbed-cover.kcl',
  }
  for (const [id, entry] of Object.entries(projects)) {
    const dir = path.join(corpus, id)
    if (fs.existsSync(path.join(dir, 'main.kcl'))) {
      assembly(dir, entry)
    } else {
      console.warn('Missing optional KCL corpus model', entry)
    }
  }
  return [...files]
}
