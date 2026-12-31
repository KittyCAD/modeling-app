import type { KeeperAppearance } from '@src/lib/playground/keeperAppearance'
import type { Human } from '@src/lib/playground/standalone/humanoid'
import * as T from 'three'
import {
  atelier,
  tau,
  zooMark,
} from '@src/lib/playground/standalone/ranger/rangerShape'

const leather = 0x69391f

export function styleHair(
  head: T.Group,
  h: Human,
  { hairColor, hairStyle = 'braids' }: KeeperAppearance
) {
  const lengths = atelier(head, true)
  const { loft, lock, finish } = atelier(head, true)
  const dye = hairColor && new T.Color(hairColor)
  const white = new T.Color(0xffffff)
  function tone(natural: number, light: number) {
    if (!dye) return natural
    return light < 0
      ? dye
          .clone()
          .multiplyScalar(1 + light)
          .getHex()
      : dye.clone().lerp(white, light).getHex()
  }
  const colors = [
    tone(0xbc8449, -0.23),
    tone(0xe9b16a, 0.042),
    tone(0xa36333, -0.52),
    tone(0xe7bd88, 0.1),
    tone(0xd19457, 0),
  ]
  const highlight = tone(0xf9d592, 0.21)
  const shadow = tone(0x9b5b31, -0.61)
  function curl(path: number[][], shade: number) {
    lock(colors[shade % colors.length], path, 0.74, 12)
    for (const k of [-1, 1])
      lock(
        k < 0 ? shadow : highlight,
        path.map(([x, y, z, r], i) => [
          x + r * k * 0.42,
          y,
          z + r * 0.655,
          i && i < path.length - 1 ? r * 0.048 : 0.08,
        ]),
        1,
        5
      )
  }
  loft(tone(0x97552c, -0.65), [
    [1493, 0, -6, 38, 26],
    [1530, 0, 6, 72, 61],
    [1588, 0, 14, 84, 76],
    [1640, 0, 40, 83, 88],
    [1688, 0, 44, 63, 70],
  ])
  const spread = hairStyle === 'bob' ? 9 : 8
  for (let i = -spread; i <= spread; i++) {
    const a = i * 0.188,
      x = Math.sin(a),
      z = -Math.cos(a)
    const roots = [
      [72 * x, 1660, 40 + 92 * z, 16],
      [86 * x, 1590, 33 + 93 * z, 19],
    ]
    if (hairStyle === 'ponytail') {
      lock(
        colors[(i + 10) % 5],
        [
          ...roots,
          [82 * x, 1542 - 14 * x, 13 + 80 * z, 18],
          [61 * x - 6, 1515 - 12 * x, -42 + 34 * z, 14],
          [17 * x - 22, 1516, -93, 9],
        ],
        0.8
      )
      continue
    }
    if (hairStyle === 'bob') {
      lock(
        colors[(i + 10) % 5],
        [
          ...roots,
          [100 * x, 1537, 31 + 106 * z, 19],
          [108 * x, 1496, 37 + 112 * z, 18],
          [102 * x, 1473, 43 + 107 * z, 16],
          [92 * x, 1466 - 9 * x * x + 4 * Math.sin(i * 7), 47 + 98 * z, 1],
        ],
        0.8
      )
      continue
    }
    lock(
      colors[(i + 10) % 5],
      [
        ...roots,
        [87 * x + 6, 1535, 20 + 82 * z, 17],
        [78 * x, 1495, 13 + 58 * z, 14],
        [68 * x - 7, 1460 + 13 * Math.sin(i * 7), 11 + 53 * z, 1],
      ],
      0.8
    )
  }
  for (const s of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      const roots = [
        [58 * s, 1650, 81 - i * 13, 14],
        [(70 + i * 4) * s, 1611, 98 - i * 17, 17],
      ]
      if (hairStyle === 'bob') {
        curl(
          [
            ...roots,
            [s * (78 + i * 6), 1562, 99 - i * 15, 17],
            [s * (88 + i * 7), 1502, 106 - i * 16, 17],
            [s * (83 + i * 7), 1466 - 4 * s + i * 2, 113 - i * 18, 13],
            [s * (70 + i * 9), 1448 - 4 * s + i * 3, 118 - i * 19, 0.4],
          ],
          i
        )
      } else if (hairStyle === 'ponytail') {
        curl(
          [
            ...roots,
            [s * (84 + i * 3), 1560 + i * 3, 81 - i * 16, 15],
            [s * (89 + i * 2), 1529 + i * 5, 33 - i * 13, 14],
            [s * 70, 1514 + i * 4, -25 - i * 6, 13],
            [s * 22 - 20, 1516, -94, 3],
          ],
          i
        )
      } else
        curl(
          [
            ...roots,
            [s * (76 + i * 5), 1562, 88 - i * 16, 16],
            [s * (66 + i * 6), 1515, 90 - i * 12, 15],
            [s * 75, 1474, 99 - i * 7, 6],
          ],
          i
        )
    }
    curl(
      [
        [s * 58, 1640, 107, 12],
        [s * 68, 1600, 111, 10],
        [s * 62, 1560, 109, 7],
        [s * 72, 1531, 105, 4],
        [s * 55, 1502, 120, 0.2],
      ],
      3
    )
    curl(
      [
        [s * 65, 1600, 111, 2],
        [s * 60, 1570, 117, 2],
        [s * 62, 1542, 120, 1],
        [s * 46, 1522, 133, 0.05],
      ],
      1
    )
    // Loose temple strands and fine loops escaping the plaits.
    for (let i = 0; i < 3; i++) {
      const dy = 8 * s - 6 * i
      lock(
        [tone(0xf5cf90, 0.17), tone(0xb9743b, -0.32), tone(0xeab96a, 0.06)][i],
        [
          [s * (68 + i * 6), 1610, 98 - i * 8, 1.5],
          [s * (75 + i * 10), 1571 + dy, 110 - i * 9, 1.2],
          [s * (86 + i * 9), 1538 + dy, 113 - i * 10, 1.05],
          [s * (77 + i * 11), 1510 + dy, 119 - i * 9, 0.68],
          [s * (60 + i * 10), 1497 + dy, 126 - i * 9, 0.04],
        ],
        0.68,
        5,
        16
      )
    }
    lock(
      highlight,
      [
        [s * 67, 1594, 115, 1],
        [s * 57, 1553, 124, 0.9],
        [s * 50, 1534 + s * 5, 135, 0.62],
        [s * 32, 1528 + s * 7, 143, 0.03],
      ],
      0.7,
      5,
      14
    )
    if (hairStyle === 'ponytail') continue
    lock(
      tone(0xd99954, 0.01),
      [
        [s * 89, 1545, 52, 2],
        [s * 107, 1514, 68, 1.8],
        [s * 111, 1480 + s * 6, 84, 1],
        [s * 103, 1463, 94, 0.56],
        [s * 94, 1466, 100, 0.05],
      ],
      0.65,
      5,
      17
    )
    if (hairStyle !== 'braids') continue
    for (let i = 0; i < 3; i++) {
      const y = 1484 - i * 51 + s * 5,
        z = 96 + i * 21,
        x = 88 + i * 3
      lengths.lock(
        i === 1 ? tone(0xc38443, -0.14) : highlight,
        [
          [s * x, y, z, 1],
          [s * (x + 17), y - 16, z + 6, 0.82],
          [s * (x + 18), y - 32, z + 15, 0.6],
          [s * x, y - 49, z + 22, 0.06],
        ],
        1,
        4,
        12
      )
    }
    // Plaited rope over each collar, staggered overlaps
    for (let j = 0; j < 3; j++) {
      const path = []
      for (let i = 0; i <= 36; i++) {
        const f = i / 36,
          a = f * tau * 3.25 + (j * tau) / 3
        path.push([
          s * (75 + 19 * f + 10 * Math.sin(a) + 6 * Math.sin(f * 5)),
          1507 - f * (195 + s * 8),
          77 + 79 * f + 12 * Math.sin(Math.PI * f) + 7 * Math.cos(a * 2),
          11 - 4 * f,
        ])
      }
      lengths.lock(colors[[0, 3, 1][j]], path, 1, 9, 74)
      lengths.lock(
        highlight,
        path.map(([x, y, z, r]) => [x + 2, y, z + r * 0.95, 0.65]),
        1,
        5,
        74
      )
    }
    const y = 1312 - s * 8
    lengths.oval(leather, s * 89, y, 156, 16, 9, 15)
    lengths.oval(0xd6953d, s * 89, y, 170, 7, 7, 3)
    for (let i = -1; i <= 1; i++)
      lengths.lock(
        colors[i + 1],
        [
          [s * 89, y - 3, 157, 6],
          [s * (91 + i * 7), y - 23, 176, 9],
          [s * (83 + i * 9), y - 49, 188, 6],
          [s * (72 + i * 11), y - 65 + i * 6, 189, 0.1],
        ],
        0.75,
        9
      )
  }
  // Side part with shorter wisps across the forehead
  for (let i = 0; i < 4; i++)
    curl(
      [
        [-24, 1661, 113 - i * 4, 12],
        [9 + i * 6, 1643 + i * 4, 147 - i * 5, 13],
        [36 + i * 6, 1623 + i * 4, 148 - i * 6, 10],
        [59 + i * 4, 1610 + i * 4, 128 - i * 6, 6],
        [72 + i * 4, 1618, 106 - i * 7, 0.1],
      ],
      i
    )
  curl(
    [
      [-15, 1655, 130, 12],
      [-42, 1633, 142, 17],
      [-58, 1608, 128, 12],
      [-72, 1582, 105, 1],
    ],
    1
  )
  curl(
    [
      [-10, 1650, 143, 7],
      [-18, 1621, 155, 6],
      [-11, 1600, 154, 3],
      [5, 1597, 155, 0.1],
    ],
    3
  )
  curl(
    [
      [-30, 1642, 150, 2],
      [-33, 1614, 151, 2],
      [-24, 1599, 149, 0.1],
    ],
    0
  )
  lock(
    highlight,
    [
      [-12, 1651, 146, 1.3],
      [-4, 1627, 158, 1.1],
      [14, 1609, 161, 0.88],
      [37, 1604, 150, 0.54],
      [52, 1610, 137, 0.02],
    ],
    0.6,
    5,
    19
  )
  lock(
    tone(0xe3a958, 0.025),
    [
      [-46, 1637, 151, 1.7],
      [-53, 1612, 145, 1.3],
      [-49, 1592, 142, 0.8],
      [-44, 1591, 145, 0.03],
    ],
    0.62,
    5,
    14
  )

  const hair = finish()
  hair.name = 'Hair'
  if (hairStyle === 'bob') return [hair]
  if (hairStyle === 'ponytail') {
    // Gather the hair below the rear brim, then sweep over one shoulder.
    lengths.oval(leather, -22, 1516, -90, 29, 22, 13)
    lengths.oval(0xd6953d, -48, 1516, -88, 4, 7, 6)
    for (let i = 0; i < 12; i++) {
      const a = (tau * i) / 12,
        x = Math.sin(a),
        z = Math.cos(a)
      const path = [
        [-22 + 13 * x, 1516 + 10 * z, -95, 8],
        [-45 + 25 * x, 1516 + 15 * z, -125 + 10 * z, 13],
        [-80 + 31 * x, 1465, -155 + 25 * z, 17],
        [-108 + 24 * x, 1395, -142 + 20 * z, 14],
        [-95 + 19 * x, 1320 + 6 * z, -149 + 16 * z, 11],
        [-112 + 14 * x, 1260 + 14 * x, -173 + 11 * z, 7],
        [
          -127 + 19 * x,
          1233 + 18 * Math.sin(i * 7) + 10 * z,
          -155 + 17 * z,
          0.2,
        ],
      ]
      lengths.lock(colors[i % 5], path, 0.87, 10, 36)
      lengths.lock(
        highlight,
        path.map(([u, v, w, r]) => [
          u + 0.95 * r * x,
          v,
          w + 0.8 * r * z,
          r * 0.044,
        ]),
        1,
        5,
        36
      )
    }
  }

  // Bind the roots to the skull and let the chest carry the lower locks
  // so a head turn can't drag them through the shirt.
  const fixed = lengths.finish()
  fixed.removeFromParent()
  const geo = fixed.geometry
  const p = geo.attributes.position
  const chest = h.skeleton.bones.indexOf(h.bones.spine_03)
  const skull = h.skeleton.bones.indexOf(h.bones.head)
  const idx = [],
    w = []
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i)
    const f = T.MathUtils.smoothstep(y, 1360, 1509)
    const lift =
      (17 * Math.sin(Math.PI * f) + 5 * (1 - f)) *
      (hairStyle === 'ponytail' ? -1 : 1)
    p.setXYZ(i, p.getX(i) * 0.001, y * 0.001, (p.getZ(i) + lift) * 0.001)
    idx.push(chest, skull, 0, 0)
    w.push(1 - f, f, 0, 0)
  }
  geo.setAttribute('skinIndex', new T.Uint16BufferAttribute(idx, 4))
  geo.setAttribute('skinWeight', new T.Float32BufferAttribute(w, 4))
  const locks = new T.SkinnedMesh(geo, fixed.material)
  locks.name = hairStyle === 'braids' ? 'Braids' : 'Ponytail'
  locks.bind(h.skeleton, new T.Matrix4())
  locks.frustumCulled = false
  locks.castShadow = true
  h.root.add(locks)
  return [hair, locks]
}

export function crown(head: T.Group, worker = false) {
  const hat = atelier(head)
  const { loft, lock, grid, finish } = hat
  if (worker) hardHat(hat)
  else {
    const brim = (a: number, r: number) => {
      const w = 86 + 127 * r,
        d = 99 + 110 * r
      const fall =
        22 * Math.cos(a) -
        28 +
        17 * Math.sin(3 * a + 0.38) -
        11 * Math.sin(a) +
        6 * Math.sin(5 * a - 0.3)
      const curl = 10 * Math.sin(2 * a + 0.9) * r ** 5
      return [
        w * Math.sin(a),
        1643 + 11 * Math.cos(a) + r * r * fall + curl,
        42 + d * Math.cos(a),
      ]
    }
    grid(0xbe8a50, 72, 10, (u, v) => [...brim(tau * u, v), 0.86 + 0.14 * v])
    for (const r of [0.84, 0.92, 1])
      lock(
        r === 1 ? 0x815333 : 0xe4b978,
        Array.from({ length: 73 }, (_, i) => [
          ...brim((tau * i) / 72, r),
          r === 1 ? 3.2 : 0.65,
        ]),
        1,
        6,
        144
      )
  }
  // The crown is two panels joined along the sides. The missing section
  // of each side seam is a bound, oval opening matching the ear root.
  const profile = new T.CatmullRomCurve3(
    (worker
      ? [
          [113, 1637, 42],
          [112, 1647, 42],
          [110, 1657, 42],
          [109, 1666, 42],
          [107, 1676, 42],
          [104, 1687, 42],
          [99, 1699, 42],
          [91, 1712, 42],
          [79, 1724, 42],
          [63, 1733, 42],
          [40, 1740, 42],
          [0.001, 1744, 42],
        ]
      : [
          [99, 1643, 42],
          [102, 1664, 42],
          [98, 1671, 42],
          [96, 1680, 41],
          [93.5, 1691, 40],
          [91, 1702, 39],
          [88, 1712, 39],
          [83, 1719, 39],
          [76, 1722, 39],
          [63, 1724, 39],
          [42, 1724, 39],
          [0.001, 1717, 39],
        ]
    ).map((p) => new T.Vector3(...p)),
    false,
    'catmullrom'
  )
  function panel(k: number, depth: number, u: number, front: number) {
    const p = profile.getPoint(k / 11)
    const a = (2 * u - 1) * Math.acos(depth / (p.x + 11))
    return [
      p.x * Math.sin(a),
      p.y,
      p.z + front * (p.x + Math.min(11, p.x * 0.35)) * Math.cos(a),
    ]
  }
  const seam = (a: number, s: number) =>
    panel(
      6.5 + 3.5 * Math.cos(a),
      28 * Math.abs(Math.sin(a)),
      s > 0 ? 1 : 0,
      Math.sign(Math.sin(a))
    )
  const color = worker ? 0xffbd08 : 0xc99759
  for (const front of [-1, 1]) {
    grid(color, 32, 6, (u, v) => panel(3 * v, 0, u, front))
    grid(color, 32, 24, (u, v) =>
      panel(
        6.5 - 3.5 * Math.cos(Math.PI * v),
        28 * Math.sin(Math.PI * v),
        u,
        front
      )
    )
    grid(color, 32, 4, (u, v) => panel(10 + v, 0, u, front))
  }
  if (!worker)
    loft(
      leather,
      [
        [1654, 0, 42, 103, 116],
        [1664, 0, 42, 104, 117],
        [1673, 0, 42, 100, 113],
      ],
      48
    )
  // Wrap the patch and lettering over the crown and raised hatband.
  const badge = atelier(head)
  const trim = worker ? 0x152139 : 0x563820
  const field = worker ? 0x14233d : 0x1d4332
  function backing(
    color: number,
    halfWidth: number,
    halfHeight: number,
    depth: number
  ) {
    badge.grid(color, 24, 12, (u, v) => {
      const x = 2 * u - 1,
        y = 2 * v - 1
      const edge = Math.max(Math.abs(x), Math.abs(y))
      return [
        x * (halfWidth - 3 * y ** 10),
        1687 + y * (halfHeight - 3 * x ** 12),
        depth - 1.5 * edge ** 7,
        1 - 0.22 * edge ** 8,
      ]
    })
  }
  backing(trim, 45, 23, 2)
  backing(worker ? 0xe0e7f1 : 0xe8c17d, 43, 21, 3)
  backing(field, 41, 19, 4)
  badge.put(zooMark(65), 0xffffff, 0, 1687, 5.6)
  const label = badge.finish(!worker)
  label.name = 'Zoo hat badge'
  const patch = label.geometry
  const coords = patch.attributes.position
  for (let i = 0; i < coords.count; i++) {
    const x = coords.getX(i),
      y = coords.getY(i)
    let lo = 0,
      hi = worker ? 8 : 7
    for (let j = 0; j < 12; j++) {
      const k = (lo + hi) / 2
      if (profile.getPoint(k / 11).y < y) lo = k
      else hi = k
    }
    const p = profile.getPoint(hi / 11)
    const cap = p.z + (p.x + 11) * Math.sqrt(1 - (x / p.x) ** 2)
    const r = y < 1664 ? 104 + (y - 1664) * 0.1 : 104 - (4 * (y - 1664)) / 9
    const band = 42 + (r + 13) * Math.sqrt(1 - (x / r) ** 2)
    coords.setZ(
      i,
      coords.getZ(i) +
        (worker
          ? cap
          : T.MathUtils.lerp(
              band,
              cap,
              T.MathUtils.smoothstep(y, 1670, 1694)
            )) +
        0.18
    )
  }
  patch.computeVertexNormals()
  for (const s of [-1, 1]) {
    const lip = (a: number) => seam(a, s)
    lock(
      worker ? 0x283644 : 0x87512c,
      Array.from({ length: 49 }, (_, i) => [...lip((tau * i) / 48), 3]),
      1,
      7,
      96
    )
    lock(
      worker ? 0x566676 : 0xdeb072,
      Array.from({ length: 49 }, (_, i) => {
        const [x, y, z] = lip((tau * i) / 48)
        return [x + 2 * s, y + 2, z, 1]
      }),
      1,
      5,
      80
    )
    // The pinna continues under the hat to the scalp. The curled edges
    // have more volume than the rose-coloured hollow on the front.
    const ear = atelier(head)
    const tip = [
      s * ((worker ? 129 : 107) + s * 4),
      (worker ? 1806 : 1794) - 4 * s,
      24 + s * 7,
    ]
    function shell(a: number, v: number) {
      const [x, y, z] = lip(a)
      const spread = Math.sin(Math.PI * v),
        out = Math.cos(a),
        f = Math.sin(a)
      const bowl = Math.max(f, 0) ** 4.5
      return [
        T.MathUtils.lerp(x, tip[0], v) +
          s * spread * (2.2 - 9 * out - 1.3 * spread * out),
        T.MathUtils.lerp(y, tip[1], v) + spread * (5 - 4 * out),
        T.MathUtils.lerp(z, tip[2], v) +
          spread * (4 * f - 23 * bowl + 13 * out),
      ]
    }
    ear.grid(0xc98b4a, 48, 3, (u, v) => {
      const [x, y, z] = lip(tau * u)
      return [
        T.MathUtils.lerp(46 * s + (x - 74 * s) * 0.76, x, v),
        T.MathUtils.lerp(1655, y, v),
        T.MathUtils.lerp(42 + (z - 40) * 0.75, z, v),
        0.62 + 0.38 * v,
      ]
    })
    ear.grid(0xd79656, 48, 26, (u, v) => shell(tau * u, v))
    const mesh = ear.finish()
    const colors = mesh.geometry.attributes.color
    const pink = new T.Color(0xe48c72),
      tipColor = new T.Color(0x452b22),
      rim = new T.Color(0xffdfb1)
    const c = new T.Color()
    for (let j = 0; j <= 26; j++)
      for (let i = 0; i <= 48; i++) {
        const at = (4 + j) * 49 + i,
          a = (tau * i) / 48,
          v = j / 26
        const f = Math.sin(a),
          shade = Math.sin(17 * a + v * 4)
        const top = T.MathUtils.smoothstep(
          v + 0.063 * shade + 0.09 * Math.cos(a * 2),
          0.54,
          0.83
        )
        const cavity = T.MathUtils.smoothstep(f, 0.48, 0.9)
        c.setHex(0xa86737)
          .lerp(rim, T.MathUtils.smoothstep(f, -0.2, 0.3))
          .lerp(pink, cavity)
        c.lerp(tipColor, top * (1 - cavity * 0.3))
        c.multiplyScalar(
          (0.84 +
            0.16 * Math.sin(Math.PI * v) +
            0.05 * shade +
            0.036 * Math.sin(i * 11 + v)) *
            (1 - 0.5 * cavity * (1 - v))
        )
        colors.setXYZ(at, c.r, c.g, c.b)
      }
    // Fine tapered guard hairs sweep across the inner ear.
    for (let i = 0; i < 52; i++) {
      const outside = i % 2 === 1
      const a = 0.38 + 0.22 * Math.sin(i * 19.1),
        v = 0.04 + 0.52 * (i / 51) ** 2
      const t = 0.15 + 0.18 * (0.5 + 0.5 * Math.cos(i * 37))
      const tuft = [0, 0.32, 0.68, 1].map((w, j) => {
        const angle = a + w * (0.55 + 0.38 * Math.sin(i * 16.2))
        const [x, y, z] = shell(outside ? Math.PI - angle : angle, v + w * t)
        return [
          x,
          y,
          z - 1.5 + 1.7 * w + Math.sin(w * Math.PI) * 6,
          [0.08, 2.1, 1.2, 0.03][j] * (1.2 - v + 0.47 * Math.cos(i * 9.3)),
        ]
      })
      lock(i % 3 ? 0xffebcb : 0xf0c180, tuft, 0.52, 4, 6)
    }
    for (let i = 0; i < 24; i++) {
      const a = Math.PI + ((i + 0.5) / 24) * Math.PI
      const v = 0.05 + 0.42 * (0.5 + 0.5 * Math.sin(i * 25.6))
      const tuft = [0, 0.23, 0.54, 1].map((w, j) => {
        const [x, y, z] = shell(a + 0.1 * Math.cos(a) * w, v + w * 0.34)
        return [
          x + s * w * Math.cos(a),
          y,
          z + 0.5 - 2 * Math.sin(w * Math.PI),
          [0.08, 1, 0.73, 0.02][j],
        ]
      })
      lock(i % 3 ? 0xb57642 : 0x995f36, tuft, 0.45, 4, 6)
    }
    for (let i = 0; i < 9; i++) {
      const a = (tau * i) / 9
      const [x, y, z] = tip
      lock(
        i % 2 ? 0x573623 : 0x392219,
        [
          [...shell(a, 0.85), 1.4],
          [...shell(a, 0.95), 1.2],
          [
            x + s * (1.5 + 3 * Math.sin(a)),
            y + 3 + 5 * Math.sin(i * 18),
            z + 3 * Math.cos(a),
            0.1,
          ],
        ],
        0.7,
        4,
        5
      )
    }
  }
  const shell = finish(!worker)
  shell.name = worker ? 'Hard hat' : 'Ranger hat'
  if (worker) shell.material.roughness = 0.32
}

// The visor flares forward of the rain gutter. Both end in a rolled edge.
function hardHat({ grid, loft, box, lock }: ReturnType<typeof atelier>) {
  const yellow = 0xffc21b
  const graphite = 0x26384a
  const edge = (a: number, r: number) => {
    const c = Math.cos(a),
      peak = Math.max(c, 0) ** 2
    return [
      (103 + 24 * r + 27 * r * peak) * Math.sin(a),
      1643 - 6 * r + 4 * c - 10 * peak * r * r,
      42 + (114 + 22 * r + 53 * r * peak) * c,
    ]
  }
  for (const side of [-1, 1]) {
    grid(side < 0 ? 0xe49712 : yellow, 72, 7, (u, v) => {
      const [x, y, z] = edge(tau * u, v)
      return [x, y + side * 2.6, z, 0.83 + 0.2 * v]
    })
  }
  lock(
    0xffce36,
    Array.from({ length: 73 }, (_, i) => [...edge((tau * i) / 72, 1), 3.5]),
    1,
    8,
    120
  )
  loft(
    yellow,
    [
      [1636, 0, 42, 113, 124],
      [1641, 0, 42, 116, 127],
      [1649, 0, 42, 116, 127],
      [1652, 0, 42, 111, 122],
      [1652, 0, 42, 108, 119],
    ],
    64
  )
  // Molded ribs follow the shell over the crown.
  for (const s of [-1, 0, 1]) {
    const w = s === 0 ? 16 : 6
    const path = new T.CatmullRomCurve3(
      [
        [1680, 144],
        [1700, 139],
        [1719, 123],
        [1737, 94],
        [1745, 46],
        [1740, -1],
        [1728, -35],
        [1706, -60],
        [1669, -75],
      ].map(([y, z]) => new T.Vector3(s * 44, y - s * s * 7, z))
    )
    grid(0xffca25, 10, 40, (u, v) => {
      const p = path.getPoint(v)
      const dir = path.getTangent(v)
      const q = Math.sin(Math.PI * u)
      const radius =
        (s === 0 ? 10 : 6) * q * Math.min(v * 8, 1, (1 - v) * 8) - 4
      return [
        p.x + (u * 2 - 1) * w,
        p.y - radius * dir.z,
        p.z + radius * dir.y,
        0.78 + 0.23 * q,
      ]
    })
  }
  for (const s of [-1, 1]) {
    box(graphite, s * 114, 1651, 42, 11, 21, 39, 4)
    box(yellow, s * 119, 1652, 42, 4, 12, 28)
    for (let i = 0; i < 3; i++)
      box(
        graphite,
        s * (90 + i * 5),
        1669,
        109 - i * 9,
        10,
        10,
        5,
        2,
        0,
        s * (0.96 + i * 0.1)
      )
    box(0xfff5c9, s * 51, 1668, -61, 48, 16, 5, 2, 0, -s * 0.48)
  }
  box(graphite, 0, 1626, -71, 69, 24, 14, 6)
  box(0x526274, 0, 1623, -81, 28, 25, 9, 4)
}
