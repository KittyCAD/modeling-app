import type { ShopPart } from '@src/lib/playground/workshopInterior'

export function workshopStorage(box: ShopPart) {
  const steel = 0x284345
  const shadow = 0x18282c
  const brass = 0xdfab63
  const ivory = 0xeee0b9
  const spruce = 0x347165
  const denim = 0x465c76
  const clay = 0xb45639
  const ochre = 0xe9a23d
  const sides = [-1, 1]
  const center = -4.91

  // Keep the round stock off the slab in a low cradle under the window.
  for (const z of [-2.254, -0.806]) {
    box(steel, -2.77, 0.146, z, 0.94, 0.14, 0.101)
    for (const side of sides) {
      const x = -2.77 + side * 0.44
      box(steel, x, 0.382, z, 0.058, 0.61, 0.093)
      box(brass, x, 0.675, z, 0.066, 0.04, 0.101)
    }
  }
  for (let i = 0; i < 5; i++) {
    const x = -2.77 + ((i % 3) - 1) * 0.267 + (i >= 3 ? 0.1335 : 0)
    const y = i < 3 ? 0.349 : 0.58
    const length = [1.72, 1.83, 1.64, 1.79, 1.68][i]
    const metal = i === 1 || i === 3
    box(
      metal ? 0x8099a0 : 0x9a613e,
      x,
      y,
      -1.53,
      0.266,
      length,
      0.266,
      0,
      Math.PI / 2,
      'disc'
    )
    for (const s of sides)
      box(
        metal ? shadow : 0xe4b171,
        x,
        y,
        -1.53 + (s * length) / 2,
        0.219,
        0.008,
        0.219,
        0,
        Math.PI / 2,
        'disc'
      )
  }

  for (const side of sides) {
    const x = side * 2.95
    for (const end of sides) {
      const z = center + end * 0.838
      for (const edge of sides) {
        const post = x + edge * 0.31
        box(steel, post, 1.29, z, 0.061, 2.42, 0.061)
        box(shadow, post, 0.108, z, 0.09, 0.064, 0.09)
        box(brass, post, 0.149, z, 0.071, 0.018, 0.071)
      }
    }
    for (const top of [0.26, 0.91, 1.47, 2.03, 2.54]) {
      box(steel, x, top - 0.072, center, 0.64, 0.048, 1.71)
      box(0xdaa366, x, top - 0.024, center, 0.712, 0.048, 1.78)
    }

    function caseBox(
      top: number,
      offset: number,
      width: number,
      height: number,
      color: number
    ) {
      const z = center + offset
      const y = top + height / 2
      box(color, x, y, z, 0.5, height, width)
      box(shadow, x, top + height - 0.055, z, 0.506, 0.016, width + 0.006)
      box(color, x, top + height - 0.024, z, 0.536, 0.048, width + 0.026)
      // A recessed pull toward the aisle and a finger slot on the short end.
      box(shadow, x - side * 0.254, y, z, 0.014, 0.087, 0.23)
      box(brass, x - side * 0.269, y + 0.022, z, 0.03, 0.025, 0.204)
      box(shadow, x, y, z + width / 2, 0.2, 0.055, 0.016)
    }

    function reel(top: number, offset: number, wire: number) {
      const z = center + offset
      const y = top + 0.21
      function turn(color: number, diameter: number, length: number, dz = 0) {
        box(
          color,
          x,
          y,
          z + dz,
          diameter,
          length,
          diameter,
          0,
          Math.PI / 2,
          'disc'
        )
      }
      turn(wire, 0.347, 0.28)
      for (const end of sides) turn(steel, 0.42, 0.026, end * 0.15)
      turn(brass, 0.156, 0.34)
      turn(shadow, 0.09, 0.344)
      for (const edge of sides) {
        box(steel, x + edge * 0.121, top + 0.02, z, 0.046, 0.04, 0.355)
      }
    }

    caseBox(0.26, -0.39, 0.704, 0.49, side < 0 ? spruce : denim)
    caseBox(0.26, 0.39, 0.704, 0.49, side < 0 ? denim : spruce)
    const wireShelf = side < 0 ? 1.47 : 0.91
    caseBox(wireShelf, -0.49, 0.49, 0.34, steel)
    reel(wireShelf, 0.056, side < 0 ? ivory : clay)
    reel(wireShelf, 0.547, side < 0 ? ochre : ivory)
    const partsShelf = side < 0 ? 0.91 : 1.47
    caseBox(partsShelf, -0.49, 0.437, 0.32, spruce)
    caseBox(partsShelf, 0, 0.437, 0.32, side < 0 ? ochre : spruce)
    caseBox(partsShelf, 0.49, 0.437, 0.32, side < 0 ? clay : ochre)
    caseBox(2.03, -0.38, 0.61, 0.31, side < 0 ? clay : denim)
    caseBox(2.03, 0.37, 0.552, 0.236, side < 0 ? spruce : steel)
  }
}
