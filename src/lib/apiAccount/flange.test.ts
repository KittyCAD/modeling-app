import { expect, it } from 'vitest'
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'
import { configurator, stl } from '@src/lib/apiAccount/flange'
import {
  drawing,
  initial,
  materials,
  measure,
} from '@src/lib/apiAccount/flangeModel'

it('exports closed cut profiles and matching flange dimensions even at the limits', () => {
  const part = { ...initial, diameter: 90, thickness: 4, holes: 12, bore: 54 }
  const { grams, cuts } = measure(part)
  expect(grams).toBeCloseTo(
    Math.PI * (45 ** 2 - 27 ** 2 - 12 * 5 ** 2) * 4 * 0.0027
  )
  expect(cuts).toHaveLength(13)
  for (const hole of cuts.slice(1)) {
    expect(Math.hypot(hole.x, hole.y)).toBeCloseTo(35)
    expect(hole.radius).toBe(5)
  }
  const dxf = drawing(part)
  expect(dxf.match(/CIRCLE/g)).toHaveLength(14)
  expect(dxf).toContain('$INSUNITS\r\n70\r\n4')
  const mesh = new STLLoader().parse(stl(part))
  mesh.computeBoundingBox()
  expect(mesh.boundingBox?.max.toArray()).toEqual([45, 45, 4])
  expect(mesh.boundingBox?.min.toArray()).toEqual([-45, -45, 0])
  mesh.dispose()
})

it('packages a self-contained drawing with the chosen material and hole count', () => {
  const part = { ...initial, material: materials[2], holes: 7 }
  const html = configurator(part)
  expect(html).toContain(JSON.stringify(part))
  expect(html).toContain('function drawing(')
  expect(html).not.toMatch(/https?:|ZOO_API_TOKEN|\/\* (MODEL|PART) \*\//)
})
