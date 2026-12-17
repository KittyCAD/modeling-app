import { ExtrudeGeometry, Mesh, MeshBasicMaterial, Path, Shape } from 'three'
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js'
import { type initial, measure } from '@src/lib/apiAccount/flangeModel'
import portableModel from '@src/lib/apiAccount/flangeModel.js?raw'
import page from '@src/lib/apiAccount/flange.html?raw'
import type { Language } from '@src/lib/apiAccount/exampleCode'

export type Flange = typeof initial

export function plate(part: Flange) {
  const shape = new Shape()
  shape.absarc(0, 0, part.diameter / 2, 0, 2 * Math.PI)
  for (const cut of measure(part).cuts) {
    const hole = new Path()
    hole.absarc(cut.x, cut.y, cut.radius, 0, 2 * Math.PI, true)
    shape.holes.push(hole)
  }
  return new ExtrudeGeometry(shape, {
    depth: part.thickness,
    curveSegments: 48,
    bevelEnabled: false,
  })
}

export function stl(part: Flange) {
  const mesh = new Mesh(plate(part), new MeshBasicMaterial())
  try {
    return new STLExporter().parse(mesh)
  } finally {
    mesh.geometry.dispose()
    mesh.material.dispose()
  }
}

export function configurator(part: Flange) {
  const data = JSON.stringify(part).replaceAll('<', '\\u003c')
  return page
    .replace('/* MODEL */', () => portableModel)
    .replace('/* PART */', () => data)
}

// The STL is exported in ASCII so both SDKs can send the same bytes.
export function sdkExample(part: Flange, language: Language) {
  const { density } = part.material
  const estimate = measure(part).grams.toFixed(1)
  if (language === 'Python')
    return `from pathlib import Path
from kittycad import KittyCAD
from kittycad.models import FileImportFormat, UnitDensity, UnitMass

result = KittyCAD().file.create_file_mass(
    src_format=FileImportFormat("stl"),
    material_density=${density},
    material_density_unit=UnitDensity("kg:m3"),
    output_unit=UnitMass("g"),
    body=Path("flange.stl").read_bytes(),
)
if result is None or result.mass is None:
    raise RuntimeError(result)
print("File mass", result.mass, "g")
print("Design estimate", ${estimate}, "g")`
  return `import { readFile } from "node:fs/promises"
import { Client, file } from "@kittycad/lib"

const token = process.env.ZOO_API_TOKEN
if (!token) throw new Error("Set ZOO_API_TOKEN first")
const result = await file.create_file_mass({
  client: new Client({ token }),
  src_format: "stl",
  material_density: ${density},
  material_density_unit: "kg:m3",
  output_unit: "g",
  body: await readFile("flange.stl", "ascii"),
})
if (result.mass == null) throw new Error(JSON.stringify(result))
console.log("File mass", result.mass, "g")
console.log("Design estimate", ${estimate}, "g")`
}
