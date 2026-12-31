// An A1 sheet has two SVG units per millimetre. Plan coordinates are metres
// from the south-west grid intersection. All scales refer to full-size print.
const ink = '#153545'
const blue = '#326385'
const muted = '#597483'
const rule = '#aec2c9'
const teal = '#147568'
const orange = '#a63e19'
const amber = '#c27818'
const n = (number) => Number(number.toFixed(3))
const rect = (x, y, w, h, fill = 'none', stroke = 'none', sw = 1) =>
  `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`
const line = (x, y, u, v, color = rule, weight = 1, pattern = '') =>
  `<line x1="${n(x)}" y1="${n(y)}" x2="${n(u)}" y2="${n(v)}" stroke="${color}" stroke-width="${weight}"${pattern ? ` stroke-dasharray="${pattern}"` : ''}/>`
const xmlText = (value) =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
const text = (x, y, value, style = '', anchor = 'start', fill = ink) =>
  `<text x="${n(x)}" y="${n(y)}" class="${style}" text-anchor="${anchor}" fill="${fill}">${xmlText(value)}</text>`
const center = (x, y, value, style = 'tag', fill = ink) =>
  text(x, y, value, style, 'middle', fill)
const end = (x, y, value, style = 'small', fill = muted) =>
  text(x, y, value, style, 'end', fill)
const vertical = (x, y, value) =>
  `<g transform="translate(${n(x)} ${n(y)}) rotate(-90)">${center(0, 0, value, 'small')}</g>`
const ref = (x, y, id, color = ink) =>
  `<circle cx="${n(x)}" cy="${n(y)}" r="12" fill="white" stroke="${color}" stroke-width="1.3"/>${center(x, y + 5, id, 'tag', color)}`
const heading = (x, y, id, title) =>
  ref(x + 12, y - 7, id, orange) + text(x + 35, y, title, 'head')
const number = (value) =>
  value.toLocaleString('en-US', { maximumFractionDigits: 3 })
const scales = [150, 200, 250, 300, 400, 500, 600, 750, 1000, 1250, 1500, 2000]

function sheet(id, title, desc, detail, content) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="841mm" height="594mm" viewBox="0 0 1682 1188" role="img" aria-labelledby="title desc">
<title id="title">Warehouse 01 / ${title}</title>
<desc id="desc">${desc}</desc>
<defs>
  <style>
    text{font-family:Arial,sans-serif;font-size:16px}
    .title{font-size:40px;font-weight:bold;letter-spacing:-1px}
    .head{font-size:22px;font-weight:bold}
    .cap{font-size:14px;font-weight:bold;letter-spacing:2px}
    .small,.tag,.tiny,.id{font-family:Consolas,monospace;font-size:14px}
    .tag,.id{font-weight:bold}
    .tiny{font-size:11px}
    .id{font-size:21px}
  </style>
  <pattern id="sand" width="7" height="7" patternUnits="userSpaceOnUse">
    <rect width="7" height="7" fill="#e6e3dc"/><circle cx="2" cy="3" r="0.8" fill="#887963"/>
  </pattern>
  <pattern id="pad" width="11" height="11" patternUnits="userSpaceOnUse">
    <rect width="11" height="11" fill="#dce7ec"/><path d="M0 11L11 0" stroke="#a1b5be" />
  </pattern>
</defs>
${rect(0, 0, 1682, 1188, 'white')}
${rect(27, 27, 1628, 1134, 'none', ink, 1.6)}
${rect(50, 58, 7, 64, orange)}
${text(76, 74, 'ZOO DESIGN STUDIO   /   WAREHOUSE 01', 'cap', 'start', orange)}
${text(74, 119, title, 'title')}
${text(1140, 78, detail, 'cap')}
${text(1140, 113, 'SCALES AT A1   /   METRES', 'small', 'start', muted)}
${end(1632, 113, id, 'title', ink)}
${line(50, 145, 1632, 145, ink, 1.6)}
${content.join('\n')}
${line(50, 1101, 1632, 1101, ink, 1.6)}
${text(50, 1138, 'SIMULATION CONCEPT ONLY', 'cap', 'start', orange)}
${text(386, 1138, 'FOR SPATIAL REVIEW   /   NO CONSTRUCTION OR LOAD APPROVAL', 'small', 'start', muted)}
${end(1632, 1138, `WAREHOUSE 01   /   ${id === 'A-101' ? '01' : '02'} OF 02`, 'tag', ink)}
</svg>\n`
}

function grid(items, layout, cx, cy, scale, floor) {
  const { width, depth } = layout
  const k = 2000 / scale
  const X = (x) => cx + (x - width / 2) * k
  const Y = (y) => cy - (y - depth / 2) * k
  const box = (x, y, w, d, ...style) =>
    rect(X(x), Y(y + d), w * k, d * k, ...style)
  const centeredBox = ([x, y, , w, d], ...style) =>
    box(x - w / 2, y - d / 2, w, d, ...style)
  const l = X(0),
    r = X(width),
    top = Y(depth),
    bottom = Y(0)
  const h = floor ? top - 78 : bottom + 28
  const v = l - 64
  const tick = (x, y) => line(x - 4, y + 4, x + 4, y - 4, muted, 1.3)
  items.push(
    box(0, 0, width, depth, '#f9fbfc'),
    line(l, h, r, h, muted),
    line(v, top, v, bottom, muted),
    vertical(v - 14, cy, depth.toFixed(2))
  )
  for (let x = 0; x <= width; x += 12) {
    const u = X(x)
    items.push(
      line(u, top - 22, u, bottom + 13, rule, 1, '11 4 2 4'),
      ref(u, top - 28, x / 12 + 1),
      line(u, h - 5, u, h + 5, muted),
      tick(u, h)
    )
    if (x < width) {
      items.push(
        center(
          X(x + 6),
          h - 7,
          k < 4 ? '12' : '12.00',
          k < 5 ? 'tiny' : 'small'
        )
      )
    }
  }
  const labels = ['A', 'B', 'C']
  for (const [i, letter] of labels.entries()) {
    const y = Y(i * 24)
    items.push(
      line(v - 5, y, r + 10, y, rule, 1, '11 4 2 4'),
      tick(v, y),
      ref(l - 35, y, letter)
    )
    if (i < 2) {
      items.push(vertical(v + 18, Y(12 + i * 24), '24.00'))
    }
  }
  return { k, X, Y, box, centeredBox, l, r, top, bottom }
}

const uses = {
  m: ['Manufacturing', '#dbe6ec', '#47687c'],
  a: ['Assembly', '#d9eeff', '#337eb4'],
  d: ['Delivery', '#fff1c8', amber],
  p: ['Packing', '#d5f1eb', teal],
  o: ['Overseer’s office', '#e5e4ee', '#605b87'],
  t: ['DFM portal pads', '#e8eff1', '#536d77'],
}

function site(items, layout, docks) {
  const { width, depth, apronX } = layout
  const scale = scales.find(
    (s) => s >= 1000 && ((width + 95) * 2000) / s <= 480
  )
  const k = 2000 / scale
  const X = (x) => 1370 + (x - width / 2) * k
  const Y = (y) => 778 - y * k
  const box = (x, y, w, d, ...style) =>
    rect(X(x), Y(y + d), w * k, d * k, ...style)
  const gate = Math.max(width - 12, apronX + 6)
  items.push(
    line(1110, 557, 1632, 557),
    heading(1110, 596, 2, 'Site access'),
    end(1632, 596, `NORTH UP   /   1 : ${scale}`),
    box(-47, -85, width + 92, 9, '#b6c6cd'),
    box(-47, -76, 11, 140, '#b6c6cd'),
    box(gate - 6, -76, 12, 16, '#b6c6cd'),
    box(-36, -60, width + 72, depth + 90, '#f0f3f5', muted),
    box(-30, depth + 11.5, width + 60, 17, '#dcebdc'),
    box(-31.5, -50.5, 23, 51, '#dcebdc'),
    box(width + 13, -48.5, 20, 105, '#dcebdc'),
    box(-20, 29, 16, 10, '#dcebdc'),
    box(-20, 52, 16, 6, '#dcebdc'),
    box(apronX, -36, width - apronX, 36, '#f9e4af', amber),
    box(apronX, -51, width - apronX, 15, 'url(#pad)', amber),
    box(0, 0, width, depth, 'white', ink, 1.6),
    box(-4.4, 41.3, 4, 5.4, ink),
    line(X(-42), Y(44), X(0), Y(44), teal, 4),
    line(X(-42), Y(20), X(0), Y(20), blue, 4),
    line(X(gate), Y(-80), X(gate), Y(-28), orange, 4),
    center(X(width / 2), Y(24) + 5, '01', 'id')
  )
  for (const y of [29, 47]) {
    for (let i = 0; i < 4; i++) {
      items.push(box(-29, y + 3 * i, 6, 3, 'white', blue, 0.7))
    }
  }
  for (const b of docks) {
    items.push(box(b.x + 1.4, -2, 3.2, 2, amber))
  }
  for (const [x, y, label, color] of [
    [-42, 44, 'V', teal],
    [-42, 20, 'G', blue],
    [gate, -77, 'T', orange],
  ]) {
    items.push(ref(X(x), Y(y), label, color))
  }
  for (const [i, [key, name, detail, color]] of [
    ['V', 'West visitors', '8 stalls • canopy • E1 check-in', teal],
    ['G', 'West freight', 'G1 drive-in at floor level', blue],
    ['T', 'South trucks', '15 m ramp to court at −1.20 m', orange],
  ].entries()) {
    const y = 988 + i * 39
    items.push(
      ref(1124, y - 5, key, color),
      text(1149, y, name),
      end(1632, y, detail)
    )
  }
}
function portalLabel(x, label) {
  if (label.length <= 23) {
    return text(x, 986, label, 'small')
  }
  const lines = label.match(/.{1,28}(?:\s+|$)|.{1,28}/gu) ?? []
  if (lines.length < 2) {
    return text(x, 986, label, 'tiny')
  }
  const more = lines.length > 2 ? '…' : ''
  return `<g><title>${xmlText(label)}</title>${text(x, 978, lines[0].trim(), 'tiny')}${text(x, 991, lines[1].trim() + more, 'tiny')}</g>`
}

function floorPlan(parts, layout) {
  const { width, depth, bays, office, packing, desk, walk, apronX } = layout
  const portals = layout.portals ?? []
  const pads = [...bays, { id: 'p01', ...packing }, ...portals]
  const docks = bays.filter((b) => b.id.startsWith('d'))
  const scale = scales.find((s) => (2000 * width) / s <= 874)
  const items = [
    line(1087, 166, 1087, 1080),
    heading(1110, 191, 1, 'Ground floor'),
    end(1632, 191, `1 : ${scale}`),
    text(
      1110,
      230,
      `${width} × ${depth} m    /    ${width / 12} × 2 SPANS`,
      'small',
      'start',
      muted
    ),
    end(1632, 230, `${number(width * depth)} m²`, 'head', ink),
    text(1110, 276, 'USE', 'tag'),
    end(1430, 276, 'QTY'),
    end(1532, 276, 'UNIT (m)'),
    end(1632, 276, 'AREA (m²)'),
  ]
  let total = 0
  const rowHeight = portals.length ? 32 : 38
  for (const [i, [key, [use, fill, stroke]]] of Object.entries(
    uses
  ).entries()) {
    const rows = key === 'o' ? [office] : pads.filter((b) => b.id[0] === key)
    if (!rows.length) {
      continue
    }
    const { width: w, depth: d } = rows[0]
    const a = rows.length * w * d
    total += a
    const rowTop = 286 + i * rowHeight
    const y = rowTop + rowHeight / 2 + 5
    items.push(
      line(1110, rowTop, 1632, rowTop),
      rect(1111, y - 13, 16, 14, fill, stroke),
      text(1140, y, use),
      end(1430, y, rows.length),
      end(1532, y, `${w} × ${d}`),
      end(1632, y, number(a), 'tag', ink)
    )
  }
  items.push(
    line(1110, 480, 1632, 480, ink),
    text(
      1110,
      510,
      `RESERVED   /   ${((100 * total) / width / depth).toFixed(1)}% OF GRID`,
      'tag'
    ),
    end(1632, 510, `${number(total)} m²`, 'head', ink),
    text(
      1110,
      537,
      docks.length === 1
        ? 'D01 handles both receiving and shipping.'
        : 'D01 receives goods. All other docks ship orders.',
      'small',
      'start',
      muted
    )
  )
  site(items, layout, docks)

  const { k, X, Y, box, centeredBox, l, r, top, bottom } = grid(
    items,
    layout,
    573,
    578,
    scale,
    true
  )
  items.push(
    `<path d="M73 235L86 189L99 235L86 225Z" fill="${ink}"/>`,
    center(86, 181, 'N'),
    box(0, 18, width - 3.2, 4, '#fff0cf', amber, 1.3),
    center(
      X(13),
      Y(20) + 5,
      k >= 8 ? '4 m FREIGHT AISLE' : '4 m',
      'tag',
      orange
    ),
    box(apronX, -4, width - apronX, 4, 'url(#pad)')
  )
  const east = width - 1.75
  for (const route of [
    walk,
    [
      [1.75, 16.75],
      [1.75, 44],
    ],
    [
      [1.75, 33.5],
      [4.4, 33.5],
    ],
    [
      [east, 26],
      [east, 4],
      [width, 4],
    ],
    [
      [east, 44],
      [width, 44],
    ],
    [
      [6, 0],
      [6, 4],
    ],
    [
      [6, 44],
      [6, depth],
    ],
  ]) {
    const points = route.map(([x, y]) => `${n(X(x))},${n(Y(y))}`).join(' ')
    items.push(
      `<polyline points="${points}" fill="none" stroke="#77b7ab" stroke-width="${n(1.62 * k)}" stroke-linejoin="round" />`
    )
  }
  items.push(
    box(0.19, 4, 1.12, 12, '#77b7ab'),
    line(X(0.75), Y(15.75), X(1.75), Y(17.1), '#77b7ab', n(k * 1.12))
  )
  for (const x of [1.75, walk[1][0], east]) {
    for (let y = 18; y <= 22; y += 0.8) {
      items.push(box(x - 0.9, y, 1.8, 0.33, 'white'))
    }
  }
  for (const b of pads) {
    const { id, x, y, width: w, depth: d } = b
    const [, fill, stroke] = uses[id[0]]
    const cx = X(x + w / 2),
      cy = Y(y + d / 2)
    items.push(box(x, y, w, d, fill, stroke, 1.5))
    if (id === 'p01') {
      items.push(centeredBox(parts('packTop')[0], ink))
    }
    if (id.startsWith('t') && k >= 9) {
      items.push(center(cx, cy + 7, id.toUpperCase(), 'id', stroke))
    } else if (k >= 9) {
      items.push(
        center(cx, cy - (id === 'p01' ? 15 : 0), id.toUpperCase(), 'id'),
        center(cx, cy + 22, `${w * d} m²`, 'small', muted)
      )
    } else {
      items.push(
        center(cx, cy + (id === 'p01' ? -6 : 4), id.toUpperCase(), 'tiny')
      )
    }
  }
  items.push(
    box(office.x, office.y, office.width, office.depth, uses.o[1], uses.o[2]),
    box(desk[0] - 1.2, desk[1] - 0.48, 2.4, 0.96, ink),
    center(
      X(desk[0]),
      Y(32.5),
      k >= 9 ? 'OVERSEER' : 'O1',
      k >= 9 ? 'tag' : 'tiny',
      uses.o[2]
    )
  )
  if (k >= 9) {
    items.push(center(X(desk[0]), Y(32.5) + 19, 'KCL desk', 'small', uses.o[2]))
  }
  for (const family of ['wall', 'officeWall']) {
    for (const part of parts(family)) {
      if (part[2] - part[5] / 2 < 0.1) {
        items.push(centeredBox(part, ink, ink, 1.25))
      }
    }
  }
  for (const part of parts('columnWeb')) {
    items.push(rect(X(part[0]) - 4, Y(part[1]) - 4, 8, 8, ink))
  }
  for (const part of parts('dockDoor')) {
    items.push(centeredBox(part, orange, orange, 2))
  }
  for (const part of parts('dockLeveller')) {
    items.push(centeredBox(part, muted))
  }
  items.push(
    end(l - 17, Y(44) + 9, 'E1', 'tag', teal),
    center(X(6), top - 10, 'E2', 'tag', teal),
    text(r + 17, Y(44) + 5, 'E3', 'tag', 'start', teal),
    text(r + 17, Y(4) + 5, 'E4', 'tag', 'start', teal),
    center(X(6), bottom + 29, 'E5', 'tag', teal),
    end(l - 17, Y(4) + 2, 'E6', 'tag', teal),
    end(l - 17, Y(20) + 9, 'G1', 'tag', orange)
  )
  for (const [i, b] of docks.entries()) {
    const x = X(b.x + b.width / 2)
    items.push(
      center(
        x,
        bottom + 29,
        docks.length === 1 ? 'IN / OUT' : i === 0 ? 'IN' : 'OUT',
        k < 6 ? 'tiny' : 'tag',
        orange
      )
    )
  }
  items.push(line(50, 966, 1065, 966))
  if (portals.length) {
    const slate = uses.t[2]
    items.push(text(52, 987, 'UNLINKED DFM PORTALS', 'cap', 'start', slate))
    for (const [i, pad] of portals.entries()) {
      const x = 312 + i * 250
      items.push(
        text(x, 987, pad.id.toUpperCase(), 'tag', 'start', slate),
        portalLabel(x + 36, pad.label)
      )
    }
    items.push(line(50, 996, 1065, 996), '<g transform="translate(0 9)">')
  }
  items.push(
    text(52, 1005, 'PLAN KEY', 'cap'),
    rect(52, 1022, 34, 10, '#77b7ab'),
    text(99, 1033, 'Walkway'),
    rect(52, 1055, 34, 10, '#fff0cf', amber),
    text(99, 1066, 'Freight aisle'),
    rect(245, 1022, 10, 10, ink),
    text(266, 1033, 'Steel column'),
    rect(245, 1055, 10, 10, uses.o[1], uses.o[2]),
    text(266, 1066, 'Office'),
    text(445, 1005, 'NOMINAL OPENINGS', 'cap'),
    text(445, 1033, 'E1–E6    1.4 × 2.3 m', 'small'),
    text(445, 1058, 'G1       5.0 × 5.0 m', 'small'),
    text(445, 1083, 'DOCKS    3.2 × 3.6 m', 'small'),
    text(726, 1005, 'GRID DATUM   /   1-A   ±0.00', 'tag')
  )
  const step = k < 7 ? 10 : 5
  for (const i of [0, 1, 2, 3]) {
    items.push(
      rect(726 + i * step * k, 1055, step * k, 10, i % 2 ? 'white' : ink, ink),
      center(726 + i * step * k, 1045, String(i * step), 'small')
    )
  }
  items.push(center(726 + 4 * step * k, 1045, `${4 * step} m`, 'small'))
  if (portals.length) {
    items.push('</g>')
  }
  return sheet(
    'A-101',
    'Floor plan and site access',
    `${width} by ${depth} metre grid. The northwest office overlooks manufacturing.${portals.length ? ' Three unlinked DFM portal pads occupy the northeast corner.' : ''} Assembly, packing and ${docks.length} dock positions line the south side.`,
    'GROUND FLOOR',
    items
  )
}
function baseDetail(items, parts) {
  const X = (y) => 1040 + 100 * y
  const Z = (z) => 353 - 100 * z
  const pad = parts('footing')[0],
    pier = parts('pedestal')[0]
  const slab = parts('slab')[0][5],
    film = parts('vaporBarrier')[0][5]
  const stone = parts('subbase')[0][5],
    beam = parts('gradeBeam')[0]
  const plate = parts('basePlate')[0]
  const first = parts('columnWeb')[0]
  const column = first[4] + 2 * parts('columnFlange')[0][4]
  items.push(
    heading(837, 187, 2, 'Interior column base'),
    end(1632, 187, '1 : 20'),
    rect(X(-1.65), Z(0), 330, 100 * slab, 'url(#pad)', ink),
    rect(X(-1.65), Z(-slab - film), 330, 100 * stone, 'url(#sand)', ink),
    line(X(-1.65), Z(-slab), X(1.65), Z(-slab), teal, 3),
    rect(
      X(-pier[4] / 2),
      Z(-slab),
      100 * pier[4],
      100 * pier[5],
      'url(#pad)',
      ink
    ),
    rect(X(-pad[4] / 2), Z(-1.5), 100 * pad[4], 100 * pad[5], 'url(#pad)', ink),
    rect(X(-plate[4] / 2), Z(plate[5]), 100 * plate[4], 100 * plate[5], ink),
    rect(
      X(-column / 2),
      Z(1.05),
      100 * column,
      100 * (1.05 - plate[5]),
      blue,
      ink
    ),
    rect(
      X(-column / 2 + 0.024),
      Z(1.05),
      100 * (column - 0.048),
      100 * (1.05 - plate[5]),
      '#89a6b8',
      ink
    ),
    line(X(0), Z(1.24), X(0), Z(-2.24), muted, 1, '11 4 2 4'),
    text(875, 342, '±0.00', 'tag'),
    text(875, 588, `−${(1.5 + pad[5]).toFixed(2)}`, 'tag')
  )
  for (const [, y, z, , w, h] of parts('anchor').filter(
    ([x, y]) => x === 0.24 && Math.abs(y) < 1
  )) {
    items.push(rect(X(y - w / 2), Z(z + h / 2), 100 * w, 100 * h, ink))
  }
  const notes = [
    [0.16, 0.86, 251, `0.36 × ${column.toFixed(2)} steel column`],
    [
      0.34,
      plate[5] / 2,
      290,
      `${plate[3]} × ${plate[4]} × ${plate[5]} base plate`,
    ],
    [0.95, -slab / 2, 329, `${slab.toFixed(2)} concrete slab`],
    [1.18, -slab, 368, `${n(film * 1000)} mm vapor barrier`],
    [1.46, -slab - stone / 2, 407, `${number(stone)} granular subbase`],
    [0.24, -0.9, 451, `${pier[4]} square pedestal`],
    [
      0.78,
      pad[2],
      535,
      `F1     ${pad[3].toFixed(2)} square × ${pad[5].toFixed(2)}`,
    ],
  ]
  for (const [y, z, v, label] of notes) {
    const x = X(y),
      u = Z(z)
    items.push(
      `<circle cx="${n(x)}" cy="${n(u)}" r="3" fill="${orange}"/>`,
      line(x, u, 1234, v - 5, muted),
      line(1234, v - 5, 1260, v - 5, muted),
      text(1271, v, label)
    )
  }
  items.push(
    text(
      1271,
      581,
      `GB1    ${beam[4]} wide × ${beam[5].toFixed(2)} deep`,
      'small'
    ),
    text(
      837,
      625,
      'Membrane shown heavier for clarity. Ground conditions and reinforcement remain open.',
      'small',
      'start',
      muted
    ),
    text(
      837,
      650,
      'Column foundations only. Check machine reactions, joints and anchors before fit-out.',
      'small',
      'start',
      muted
    )
  )
}

function transverse(items, parts) {
  const X = (y) => 145 + 20 * y
  const Z = (z) => 1032 - 20 * z
  items.push(
    heading(50, 716, 3, 'Transverse section'),
    end(1632, 716, 'GRID 3   /   LOOKING WEST   /   1 : 100'),
    line(X(-2), Z(0), X(50), Z(0), muted)
  )
  for (const [i, y] of [0, 24, 48].entries()) {
    const x = X(y)
    items.push(
      line(x, 749, x, 1083, rule, 1, '11 4 2 4'),
      ref(x, 741, 'ABC'[i])
    )
    if (i < 2) {
      items.push(
        center(
          X(y + 12),
          757,
          `3% FALL TO ${i === 0 ? 'SOUTH' : 'NORTH'}`,
          'tag',
          blue
        ),
        line(x + 15, 1061, x + 213, 1061, muted),
        line(x + 267, 1061, x + 465, 1061, muted),
        center(X(y + 12), 1066, '24.00', 'small')
      )
    }
  }
  items.push(
    vertical(X(-2.5), Z(5.2), '10.40 TO TRUSS'),
    line(X(-2), Z(0), X(-2), Z(10.4), muted),
    line(X(-2), Z(10.4), X(0), Z(10.4), muted)
  )
  for (const family of [
    'footing',
    'pedestal',
    'slab',
    'gradeBeam',
    'columnWeb',
    'trussWeb',
    'trussPost',
    'trussTop',
    'trussBottom',
    'purlin',
    'roofLiner',
    'roofSheet',
    'clerestory',
    'wall',
  ]) {
    const atGrid = parts(family).filter(
      ([x, , , w]) => Math.abs(x - 24) <= w / 2
    )
    for (const [, y, z, , depth, h, roll] of atGrid) {
      const finish = ['footing', 'pedestal', 'slab', 'gradeBeam'].includes(
        family
      )
        ? 'url(#pad)'
        : family === 'clerestory'
          ? '#62bcae'
          : family === 'roofLiner'
            ? muted
            : family === 'trussWeb'
              ? blue
              : ink
      items.push(
        `<g transform="translate(${n(X(y))} ${n(Z(z))}) rotate(${-roll})">${rect(-depth * 10, -h * 10, depth * 20, h * 20, finish, ink, 0.55)}</g>`
      )
    }
  }
  for (const [level, label] of [
    [13.32, 'Roof at ridge'],
    [12.6, 'Roof at eave grid'],
    [10.4, 'Truss underside'],
    [9.4, 'Glazing head'],
    [7, 'Glazing sill'],
    [0, 'Finished floor'],
    [-2.1, 'Footing base'],
  ]) {
    const y = Z(level)
    const v = y + (level === 13.32 ? -8 : level === 12.6 ? 2 : 0)
    const value =
      (level > 0 ? '+' : level < 0 ? '−' : '±') + Math.abs(level).toFixed(2)
    items.push(
      line(1114, y, 1160, y, rule),
      line(1160, y, 1186, v, rule),
      line(1186, v, 1250, v, rule),
      text(1262, v + 5, value, 'tag'),
      text(1348, v + 5, label)
    )
  }
}

function foundation(parts, layout) {
  const { width, depth } = layout
  const scale = scales.find((s) => s >= 250 && (width * 2000) / s <= 580)
  const pads = parts('footing')
  const items = [
    line(809, 163, 809, 658),
    line(50, 677, 1632, 677),
    heading(50, 187, 1, 'Foundation plan'),
    end(782, 187, `NORTH UP   /   1 : ${scale}`),
  ]
  const { centeredBox, X, Y, box, k } = grid(
    items,
    layout,
    450,
    430,
    scale,
    false
  )
  items.push(box(0, 0, width, depth, 'none', muted))
  for (const beam of parts('gradeBeam')) {
    items.push(centeredBox(beam, muted))
  }
  for (const f of pads) {
    items.push(centeredBox(f, 'url(#pad)', ink))
  }
  for (const f of parts('pedestal')) {
    items.push(centeredBox(f, ink))
  }
  items.push(
    center(
      X(width * 0.745),
      Y(36),
      `F1   /   ${pads.length} COLUMN PADS`,
      'tag'
    ),
    center(X(width * 0.745), Y(12), 'GB1   /   PERIMETER', 'tag'),
    line(X(24), Y(0) + k, X(24), Y(depth) - k, orange, 1.4, '15 4 2 4')
  )
  baseDetail(items, parts)
  transverse(items, parts)
  return sheet(
    'S-201',
    'Foundation and transverse section',
    `${pads.length} pads and perimeter beams. Typical column base and section looking west across two 24 metre roof spans.`,
    'STRUCTURE',
    items
  )
}

export function warehouseDrawings(building, layout) {
  const families = new Map(
    building.families.map(({ id, elements }) => [id, elements])
  )
  const parts = (id) => families.get(id)
  return {
    'design/floor-plan.svg': floorPlan(parts, layout),
    'design/foundation.svg': foundation(parts, layout),
  }
}
