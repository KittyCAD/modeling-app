import { details } from './rangerPatterns'
import { drape } from './rangerCloth'
import * as T from 'three'
import { atelier, mount, tau } from './rangerShape'

const hide = 0x6a3925,
  saddle = 0x99512a,
  edge = 0x44261d,
  brass = 0xd99d49
const olive = 0x697040

export function uniform(h: any) {
  const fabric = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, side: T.DoubleSide })
  details(drape(h, fabric))
  const chest = atelier(new T.Group())
  for (const s of [-1, 1]) {
    // A pressed collar with a raised fold and a stitched turned-down point.
    function leaf(u: number, v: number) {
      const w = u * 2 - 1
      const x = s * (46 + 48 * v + w * (9 + 21 * v))
      const y = 1326 + 65 * v - 11 * w * v + 14 * Math.abs(w) * (1 - v)
      const z = 145 - 46 * v - 14 * w * v + 10 * Math.sin(v * Math.PI) + 5 * (1 - w * w)
      return [x, y, z, 0.89 + 0.18 * Math.sin(v * 2.8) - 0.13 * w * w]
    }
    chest.grid(0xf5dfb4, 10, 10, leaf)
    chest.lock(
      0xb7935e,
      [0, 0.3, 0.6, 1].map((v) => [...leaf(1, v).slice(0, 3), 1.5]),
      1,
      6,
      10
    )
    chest.lock(
      0xffedc5,
      [0, 0.3, 0.6, 1].map((v) => [...leaf(0.9, v).slice(0, 3), 1.2]),
      1,
      6,
      10
    )
    chest.lock(
      0xe5c791,
      [
        [s * 55, 1430, 37, 9],
        [s * 78, 1406, 67, 18],
        [s * 88, 1380, 106, 24],
        [s * 62, 1350, 124, 10],
      ],
      0.33
    )
  }
  const rust = 0xb7411b
  const folds = [
    [1391, 89, 83, 0.6],
    [1407, 100, 95, 0.95],
    [1425, 91, 90, 0.58],
    [1432, 95, 93, 1],
    [1442, 95, 89, 1.12],
    [1455, 81, 77, 0.9],
    [1451, 54, 60, 0.57],
  ]
  chest.grid(rust, 48, folds.length - 1, (u, v) => {
    const [y, w, d, l] = folds[Math.round(v * (folds.length - 1))],
      a = u * tau
    const pinch = Math.sin(5 * a + v * 4) + 0.55 * Math.sin(9 * a - v * 5)
    return [
      (w + 2 * pinch) * Math.sin(a),
      y + 6 * Math.sin(2 * a + v) + 2 * pinch,
      21 + (d + 3 * pinch) * Math.cos(a),
      l + 0.09 * pinch,
    ]
  })
  // Faded block-print diamonds along the folded edge.
  for (let i = -5; i <= 5; i++) {
    const a = i * 0.19
    chest.grid(0xffb16a, 2, 2, (u, v) => {
      const t = a + 0.072 * (u - v),
        y = 1437 + 7 * (u + v - 1)
      const f = (y - 1432) / 10,
        k = (3 + f) / 6
      const r = Math.sin(5 * t + k * 4) + 0.55 * Math.sin(9 * t - k * 5)
      return [
        (96 + 2 * r) * Math.sin(t),
        y + 6 * Math.sin(2 * t + k) + 2 * r,
        21 + (94 - 4 * f + 3 * r) * Math.cos(t),
        0.8,
      ]
    })
  }
  for (const s of [-1, 1]) {
    chest.lock(
      s > 0 ? 0xd75925 : 0x9f3319,
      [
        [s * 73, 1441, 5, 18],
        [s * 87, 1420, 65, 22],
        [s * 58, 1400, 113, 24],
        [0, 1383, 130, 20],
      ],
      0.69
    )
    chest.lock(0xf39747, [
      [s * 88, 1432, 53, 1],
      [s * 74, 1420, 104, 2],
      [s * 47, 1405, 130, 2],
      [0, 1392, 143, 1],
    ])
    // Bias-cut ends with a rolled edge, one lying over the other.
    function tie(u: number, v: number) {
      const a = 2 * u - 1
      const w = 12 + 9 * Math.sin(Math.PI * v) - 9 * v ** 9
      const y = 1388 - (s > 0 ? 89 : 114) * v + 9 * s * a * v + 5 * Math.sin(v * 6)
      const z = 126 + 42 * v + 10 * Math.sin(Math.PI * v) + 4 * Math.sin(a * 4 + v * 3) + 6 * (1 - a * a)
      return [
        s * (9 + 29 * v + 5 * Math.sin(v * 5)) + a * w,
        y,
        z,
        0.94 + 0.14 * Math.sin(4 * a + v * 3) - 0.12 * a * a,
      ]
    }
    chest.grid(s > 0 ? 0xc0451b : 0xb03917, 14, 17, tie)
    for (const u of [0.09, 0.91])
      chest.lock(
        0xe88341,
        Array.from({ length: 9 }, (_, j) => {
          const [x, y, z] = tie(u, j / 8)
          return [x, y, z + 0.7, 0.7]
        }),
        1,
        4,
        20
      )
  }
  chest.grid(0xca491c, 32, 16, (u, v) => {
    const a = tau * u,
      b = Math.PI * (v - 0.5),
      p = Math.cos(b)
    const r = 1 + 0.1 * Math.sin(3 * a + b * 4) + 0.07 * Math.cos(a * 6 - 2 * b)
    return [
      27 * p * Math.sin(a) * r - 8 * b,
      1386 + 24 * Math.sin(b) + 4 * Math.sin(a),
      134 + 24 * p * Math.cos(a) * r,
      0.92 + 0.13 * Math.sin(a * 4 + 4 * b),
    ]
  })
  const strap = new T.CatmullRomCurve3(
    [
      [-127, 977, -163],
      [-127, 1197, -79],
      [-123, 1390, -61],
      [-119, 1430, 8],
      [-132, 1386, 94],
      [-141, 1270, 155],
      [-141, 1190, 131],
      [-173, 1080, 33],
      [-207, 1016, -76],
      [-211, 965, -130],
    ].map(([x, y, z]) => new T.Vector3(x, y, z))
  )
  function band(t: number, x: number, d: number) {
    const tangent = strap.getTangent(t)
    const out = tangent
      .clone()
      .cross(new T.Vector3(1, 0, 0))
      .normalize()
    return strap
      .getPoint(t)
      .addScaledVector(out.clone().cross(tangent), x)
      .addScaledVector(out, d)
      .toArray()
  }
  const section = [
    [-21, -4, 0.52],
    [-22, 3, 0.6],
    [-20, 6, 1.52],
    [-18, 6, 0.69],
    [-12, 7, 1],
    [9, 7, 1.15],
    [18, 6, 0.76],
    [20, 6, 1.53],
    [22, 3, 0.62],
    [21, -4, 0.56],
    [-21, -4, 0.52],
  ]
  chest.grid(hide, 10, 72, (u, v) => {
    const [x, d, l] = section[Math.round(u * 10)]
    return [...band(v, x, d), l + 0.08 * Math.sin(90 * v)]
  })
  for (const s of [-1, 1]) {
    for (let i = 0; i < 81; i++) {
      const t = (i + 0.1) / 81
      chest.lock(
        0xd39b61,
        [t, t + 0.006].map((f) => [...band(f, s * 16, 7), 0.88]),
        1,
        4,
        1
      )
    }
    chest.lock(
      brass,
      [-24, 0, 24].map((x) => [...band(0.494 + s * 0.017, x, 10), 3]),
      1,
      7,
      4
    )
    chest.lock(
      brass,
      [0.477, 0.494, 0.511].map((t) => [...band(t, s * 24, 10), 3]),
      1,
      7,
      4
    )
  }
  chest.lock(
    brass,
    [0.477, 0.493, 0.514].map((t) => [...band(t, 0, 12), 2]),
    1,
    6,
    4
  )
  // Anchor both ends to the satchel. Let the strap flex when the spine turns.
  const tack = chest.finish(true)
  const leather = tack.geometry
  const shoulder = h.skeleton.bones.indexOf(h.bones.spine_03)
  const hip = h.skeleton.bones.indexOf(h.bones.spine_01)
  const clavicle = h.skeleton.bones.indexOf(h.bones.clavicle_r)
  const upperarm = h.skeleton.bones.indexOf(h.bones.upperarm_r)
  const ids: number[] = [],
    strength: number[] = []
  const position = leather.attributes.position
  for (let i = 0; i < position.count; i++) {
    const w = T.MathUtils.smoothstep(position.getY(i), 1020, 1250)
    const right = T.MathUtils.smoothstep(-position.getX(i), 89, 106)
    const cap = right * T.MathUtils.smoothstep(position.getY(i), 1250, 1410)
    const reach = T.MathUtils.lerp(0.2, 0.43, T.MathUtils.smoothstep(-position.getX(i), 94, 158))
    ids.push(shoulder, hip, clavicle, upperarm)
    strength.push(w - (0.37 + reach) * cap, 1 - w, 0.37 * cap, reach * cap)
  }
  leather.scale(0.001, 0.001, 0.001)
  leather.setAttribute('skinIndex', new T.Uint16BufferAttribute(ids, 4))
  leather.setAttribute('skinWeight', new T.Float32BufferAttribute(strength, 4))
  const harness = new T.SkinnedMesh(leather, tack.material)
  harness.name = 'Scarf and satchel strap'
  harness.castShadow = true
  harness.bind(h.skeleton, new T.Matrix4())
  h.root.add(harness)
  tack.removeFromParent()

  const waist = atelier(mount(h, 'spine_01'))
  waist.loft(hide, [
    [976, 0, 44, 161, 120],
    [981, 0, 44, 177, 130],
    [1027, 0, 46, 166, 126],
    [1032, 0, 46, 148, 109],
  ])
  for (const y of [985, 1021]) {
    const w = 177 - (y - 981) * 0.24,
      d = 131 - (y - 981) * 0.085
    waist.loft(edge, [
      [y - 1, 0, 45, w, d],
      [y + 2, 0, 45, w, d],
    ])
    for (let i = -11; i <= 11; i++) {
      const a = i * 0.124
      waist.lock(
        0xcd9357,
        [-0.035, 0.035].map((t) => [(w + 1) * Math.sin(a + t), y, 45 + d * Math.cos(a + t), 0.92]),
        1,
        5,
        2
      )
    }
  }
  waist.box(saddle, 37, 1003, 174, 94, 33, 8, 4, 0, 0.16)
  for (let i = 0; i < 3; i++) waist.oval(edge, 14 + i * 23, 1003, 182 - i * i * 1.7, 3, 3, 2)
  for (const s of [-1, 1]) {
    waist.box(brass, 34 * s, 1003, 175, 8, 52, 11, 3)
    waist.box(brass, 0, 1003 + 23 * s, 175, 72, 8, 11, 3)
    waist.box(olive, s * 94, 1005, 153, 17, 67, 18, 4, 0, 0.48 * s)
  }
  waist.box(brass, 14, 1003, 184, 46, 6, 6)
  // Slouchy oilskin satchel. Compress the gussets below the fold of the flap.
  const bag = (x: number, y: number, z: number) => {
    const a = x * 0.99 + y * 0.14,
      b = y * 0.99 - x * 0.14
    return [-161 + 0.882 * a - 0.471 * z, 966 + b, -137 + 0.471 * a + 0.882 * z]
  }
  const curve = (t: number) => Math.sign(t) * Math.abs(t) ** 0.52
  const rows = [
    [-150, 1, 1],
    [-148, 56, 40],
    [-142, 76, 53],
    [-126, 85, 58],
    [-102, 88, 60],
    [-82, 86, 59],
    [-64, 87, 58],
    [-49, 85, 56],
    [-28, 80, 51],
    [0, 81, 50],
    [18, 81, 46],
    [24, 77, 38],
    [29, 58, 23],
    [31, 1, 1],
  ]
  waist.grid(0xa56537, 52, rows.length - 1, (u, v) => {
    const [y, w, r] = rows[Math.round(v * (rows.length - 1))]
    const a = u * tau,
      f = curve(Math.sin(a)),
      g = curve(Math.cos(a))
    const pinch = Math.abs(f) ** 9 * (1 - g * g)
    const pleat = Math.sin(y * 0.097 + g * 1.8) + Math.sin(y * 0.18 - a)
    return [
      ...bag(f * (w - pinch * (10 + 4 * pleat)), y + 3 * pleat + 4 * g, -21 + r * g),
      0.94 + 0.044 * pleat - 0.36 * pinch,
    ]
  })
  const lip = (x: number) => -55 + 16 * (x / 84) ** 4 + 2 * Math.sin(x * 0.06)
  const depth = (x: number) => -85 + 19 * (x / 84) ** 6
  const flap = (x: number, v: number) => {
    const f = Math.min(v * 3, 1),
      side = (x / 84) ** 6
    const a = Math.PI * Math.max(0, (v - 0.27) / 0.73)
    const y =
      lip(x) * (1 - f) +
      18 * f +
      (33 - 8 * side) * Math.sin(a) -
      6 * f * side -
      22 * Math.max(0, a - 2.3)
    const z = depth(x) + 4 * f + (60 - 10 * side) * (1 - Math.cos(a))
    return bag(x, y, z)
  }
  waist.grid(0xc38446, 28, 22, (u, v) => {
    const x = 84 - 168 * u
    return [
      ...flap(x, v),
      0.75 + 0.24 * Math.min(1, v * 7) + 0.07 * Math.sin(v * 4) - 0.08 * (x / 84) ** 8,
    ]
  })
  const edgePath = Array.from({ length: 17 }, (_, i) => 10.5 * (i - 8))
  waist.lock(
    hide,
    edgePath.map((x) => [...flap(x, 0), 3]),
    1,
    6,
    24
  )
  for (const s of [-1, 1]) {
    waist.lock(
      hide,
      Array.from({ length: 11 }, (_, i) => [...flap(s * 84, i / 10), 2.5]),
      1,
      6,
      28
    )
    for (let i = 0; i < 9; i++)
      waist.lock(
        0xf1c88e,
        [0, 0.028].map((d) => [...flap(s * 76, 0.026 + 0.052 * i + d), 1.1]),
        1,
        5,
        2
      )
  }
  for (let i = -6; i <= 6; i++)
    waist.lock(
      0xf1c88e,
      [-4, 4].map((d) => [...flap(i * 11 + d, 0.04), 1.12]),
      1,
      4,
      1
    )
  waist.lock(
    hide,
    [
      [29, -79],
      [0, -84],
      [-40, -87],
      [-65, -84],
      [-104, -83],
      [-119, -82],
    ].map(([y, z]) => [...bag(0, y, z), 15]),
    0.31
  )
  for (const y of [-88, -64])
    waist.lock(
      brass,
      [-19, 19].map((x) => [...bag(x, y, -89), 3]),
      1,
      6,
      2
    )
  for (const x of [-19, 19])
    waist.lock(
      brass,
      [-88, -64].map((y) => [...bag(x, y, -89), 3]),
      1,
      6,
      2
    )
  waist.lock(
    brass,
    [-90, -73].map((y) => [...bag(0, y, -93), 2]),
    1,
    5,
    2
  )
  for (const y of [-14, -103])
    waist.lock(
      brass,
      [0, 1, 2].map((i) => [...bag(0, y, (y > -40 ? -89 : -86) - i * 2), i === 2 ? 0.1 : 4]),
      1,
      8,
      2
    )
  waist.finish(true)
  for (const s of [-1, 1]) {
    const side = s > 0 ? '_l' : '_r'
    const arm = atelier(mount(h, 'upperarm' + side))
    const rings = [
      [149, 40, 0.65],
      [155, 56, 0.82],
      [163, 62, 0.95],
      [168, 61, 1.04],
      [175, 57, 0.8],
      [178, 53, 0.61],
      [181, 60, 0.76],
      [187, 62, 1],
      [202, 60, 0.99],
      [205, 59, 0.96],
      [206, 60, 1.26],
      [208, 60, 1.08],
      [214, 59, 0.99],
      [218, 53, 0.89],
      [217, 39, 0.59],
      [209, 32, 0.69],
    ]
    arm.grid(0xe4cfa6, 40, rings.length - 1, (u, v) => {
      const [d, r, l] = rings[Math.round(v * (rings.length - 1))],
        a = u * tau
      const bend = Math.sin(2 * a + s) + 0.66 * Math.sin(4 * a - 2 * v)
      const along = d + 4.1 * bend + 6 * Math.cos(a + s * 0.53)
      const rad = r + 2.6 * Math.cos(3 * a + s + v) + 1.4 * bend - 1.8 * Math.sin(6 * a - 2 * v)
      return [
        s * (161 + 0.675 * along + 0.738 * rad * Math.cos(a)),
        1350 - 0.738 * along + 0.675 * rad * Math.cos(a),
        23 + rad * Math.sin(a),
        l * (0.95 + 0.048 * bend),
      ]
    })
    arm.finish(true)
    const cuff = atelier(mount(h, 'calf' + side))
    const hem = [
      [156, 52, 0.64],
      [149, 69, 0.7],
      [154, 75, 0.84],
      [159, 76, 1],
      [162, 76, 0.82],
      [163, 77, 1.5],
      [165, 77, 1.1],
      [172, 77, 1],
      [190, 76, 0.97],
      [194, 77, 1.06],
      [199, 74, 1],
      [202, 67, 0.78],
      [199, 58, 0.51],
    ]
    cuff.grid(0x8c8c58, 44, hem.length - 1, (u, v) => {
      const [y, r, l] = hem[Math.round(v * (hem.length - 1))],
        a = u * tau
      const ripple = Math.cos(4 * a + s + v) + 0.68 * Math.sin(7 * a - v)
      const radius = r + 2.4 * ripple
      return [
        s * 174 + radius * Math.sin(a),
        y + 3.6 * Math.sin(a * s + v) + 3.1 * Math.cos(2 * a + s * 0.61) + 1.7 * ripple,
        24 + (radius + 3) * Math.cos(a),
        l * (0.96 + 0.045 * ripple),
      ]
    })
    cuff.finish(true)
    boot(h, s, side)
  }
}

function boot(h: any, s: number, side: string) {
  const { loft, box, lock, grid, finish } = atelier(mount(h, 'foot' + side))
  const x = s * 176
  loft(0x35261e, [
    [2, x, 75, 0.1, 0.1],
    [2, x, 75, 61, 135],
    [6, x, 75, 67, 138],
    [24, x, 75, 67, 138],
    [30, x, 75, 63, 136],
  ])
  loft(0xbe8045, [
    [25, x, 75, 68, 139],
    [31, x, 75, 68, 139],
  ])
  loft(saddle, [
    [29, x, 75, 66, 137],
    [59, x, 76, 65, 134],
    [72, x, 73, 63, 124],
    [80, x, 54, 60, 103],
    [102, x, 31, 58, 80],
    [131, x, 24, 59, 71],
    [164, x, 24, 53, 56],
    [176, x, 24, 48, 52],
  ])
  loft(hide, [
    [142, x, 24, 61, 72],
    [149, x, 24, 63, 72],
    [154, x, 24, 61, 68],
    [162, x, 24, 52, 55],
  ])
  for (let i = 0; i < 36; i++) {
    const a = (i * tau) / 36
    // Follow the welt with a strip of thread, just clear of the leather.
    grid(0xe1aa69, 2, 1, (u, v) => {
      const t = a + (u - 0.5) * 0.084
      return [x + 68.6 * Math.sin(t), 27 + 2 * v, 75 + 139.8 * Math.cos(t)]
    })
  }
  for (let i = 0; i < 6; i++) box(edge, x, 4, -26 + 41 * i, 85 + 24 * Math.sin(i * 0.63), 8, 22, 3)
  const rows = [
    [75, 176],
    [87, 143],
    [103, 111],
    [121, 100],
    [139, 96],
    [149, 95],
  ]
  for (let i = 1; i < rows.length; i++)
    for (const k of [-1, 1]) {
      const [y, z] = rows[i],
        [a, b] = rows[i - 1]
      // Rolled edge around a recessed lace hole.
      grid(brass, 10, 3, (u, v) => {
        const [radius, d, l] = [
          [6, -8, 0.61],
          [5.6, -3, 1],
          [3.5, -2, 1.4],
          [3, -6, 0.43],
        ][Math.round(v * 3)]
        return [x + 26 * k + radius * Math.sin(u * tau), y + radius * Math.cos(u * tau), z + d, l]
      })
      lock(edge, [
        [x + 26 * k, y, z - 5, 2.7],
        [x, (a + y) / 2, (z + b) / 2 + 4, 2.7],
        [x - 26 * k, a, b - 5, 2.7],
      ])
    }
  finish(true)
}
