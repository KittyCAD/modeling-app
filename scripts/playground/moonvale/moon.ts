import { box, label, oval, type Pen, sky, star } from './pixels'

const land = [
  [0, 211, 219],
  [247, 179, 86],
  [366, 148, 76],
  [478, 183, 132],
  [645, 153, 70],
  [751, 118, 79],
  [858, 162, 84],
  [976, 205, 143],
  [1149, 171, 88],
  [1270, 137, 86],
  [1390, 176, 96],
  [1523, 207, 233],
]
const end = 1756
const gems = land.flatMap(([x, y, w], i) => [
  [x + w * 0.55, y - 24],
  ...(i > 0
    ? [[land[i - 1][0] + land[i - 1][2] + 31, land[i - 1][1] - 71]]
    : []),
])
const ink = '#21193e'
function island(c: Pen, x: number, y: number, w: number, i: number) {
  const depth = w > 110 ? 92 : 30
  for (let j = 0; j < w; j += 4) {
    const h = depth + Math.round(5 * Math.sin(j * 0.4) + 7 * Math.sin(j * 0.15))
    box(c, x + j, y, 4, h, ink)
    box(c, x + j, y + 3, 4, h - 7, '#44366c')
    box(c, x + j, y + 4, 4, 10 + Math.round(Math.sin(j) * 3), '#8567a4')
    box(c, x + j, y + 2, 4, 5 + Math.round(Math.cos(j) * 2), '#b196cb')
    if (j % 16 === 0) box(c, x + j, y + 16, 4, 4, '#65508e')
  }
  box(c, x, y, w, 4, '#62a9bd')
  box(c, x, y, w, 2, '#adffeb')
  for (let j = 7; j < w - 6; j += 17) {
    if (Math.sin(j + i) < 0) continue
    box(c, x + j, y - 4, 2, 4, '#57beaf')
    box(c, x + j - 2, y - 3, 2, 2, '#87eac7')
    box(c, x + j + 1, y - 6, 3, 3, i % 2 ? '#ffb0c0' : '#ffe997')
  }
  if (w > 110) {
    for (let j = 0; j < 5; j++) {
      const a = x + 16 + (j * (w - 30)) / 5,
        b = y + 32 + ((j * 13) % 23)
      oval(c, a, b, 9, 4, '#725890')
      oval(c, a, b - 1, 9, 4, '#302650')
    }
  }
}
function cottage(c: Pen, x: number, y: number, t: number) {
  for (let i = 0; i < 4; i++) {
    const u = (t * 0.45 + i / 4) % 1
    oval(
      c,
      x + 12 + Math.sin(u * 7) * 4,
      y - 47 - u * 26,
      2 + i,
      2 + i,
      '#ffe5d565'
    )
  }
  box(c, x + 9, y - 45, 7, 24, ink)
  box(c, x - 20, y - 26, 40, 26, ink)
  box(c, x - 18, y - 25, 36, 25, '#ae6181')
  for (let j = 0; j < 12; j++) {
    box(c, x - 26 + j * 2, y - 23 - j * 2, 52 - j * 4, 3, ink)
    box(
      c,
      x - 23 + j * 2,
      y - 25 - j * 2,
      46 - j * 4,
      2,
      j % 3 ? '#eb776e' : '#ffaf83'
    )
  }
  box(c, x - 5, y - 16, 10, 16, ink)
  box(c, x + 2, y - 9, 2, 2, '#ffe685')
  oval(c, x, y - 32, 5, 5, ink)
  oval(c, x, y - 32, 3, 3, '#ffdf77')
  for (const a of [-12, 12]) {
    box(c, x + a - 4, y - 17, 8, 10, ink)
    box(c, x + a - 3, y - 16, 6, 8, '#ffe580')
    box(c, x + a, y - 16, 1, 8, '#db8255')
    oval(c, x + a, y - 12, 9, 9, '#ffd15c24')
  }
}
function portal(c: Pen, x: number, y: number, t: number) {
  for (const [i, color] of [
    ink,
    '#ffd599',
    '#6364b2',
    '#9fffee',
    '#26749b',
  ].entries()) {
    const r = 17 - i * 2
    oval(c, x, y - 23, r, r, color)
    box(c, x - r, y - 23, r * 2 + 1, 23, color)
  }
  for (let i = 0; i < 9; i++)
    box(
      c,
      x + Math.sin(i * 7 + t) * 7,
      y - 2 - ((i * 17 + t * 12) % 27),
      1,
      2,
      '#cffff4'
    )
  box(c, x - 17, y - 54, 35, 12, ink)
  label(c, 'LAKE', x, y - 52)
}
function bunny(
  c: Pen,
  x: number,
  y: number,
  f: number,
  run: boolean,
  air: boolean,
  t: number
) {
  c.save()
  c.translate(Math.round(x), Math.round(y))
  c.scale(f, 1)
  const step = run ? Math.round(Math.sin(t * 19) * 3) : 0
  for (const s of [-1, 1]) {
    const a = s * (4 + step),
      b = air ? s * 2 : Math.min(0, s * step)
    box(c, a - 3, b - 5, 7, 5, ink)
    box(c, a - 2, b - 4, 5, 3, '#ffaf81')
  }
  c.translate(0, run ? Math.abs(step) - 2 : Math.round(Math.sin(t * 3) * 0.65))
  box(c, -6, -13, 12, 10, ink)
  box(c, -4, -12, 8, 8, '#fff3de')
  box(c, -9, -12, 4, 8, '#ad8ed0')
  for (const a of [-6, 2]) {
    const h = a < 0 ? 9 : 11
    box(c, a, -21 - h, 5, h, ink)
    box(c, a + 1, -20 - h, 3, h, '#fff5df')
    box(c, a + 2, -18 - h, 1, h - 2, '#ff9caa')
  }
  oval(c, 0, -18, 10, 8, ink)
  oval(c, 0, -18, 9, 7, '#fff3de')
  oval(c, 2, -18, 7, 5, '#423569')
  // Three gold points sit just in front of the ears.
  box(c, -5, -27, 11, 5, ink)
  for (const a of [-4, 0, 4]) {
    const top = a === 0 ? -30 : -29
    box(c, a - 1, top - 1, 3, 4, ink)
    box(c, a, top, 1, 4, '#ffe45a')
    box(c, a, top, 1, 1, '#fff9bc')
  }
  box(c, -4, -26, 9, 3, '#df831d')
  box(c, -4, -26, 9, 2, '#ffda43')
  box(c, -3, -26, 3, 1, '#fff9bc')
  box(c, 0, -25, 1, 2, '#ec4761')
  box(c, -2, -20, 2, 4, '#bbfffa')
  box(c, 5, -20, 2, 4, '#bbfffa')
  box(c, -4, -16, 2, 1, '#ff99aa')
  box(c, 6, -16, 2, 1, '#ff99aa')
  box(c, -7, -12, 13, 3, '#ff595f')
  for (let i = 0; i < (run ? 14 : 8); i++)
    box(c, -7 - i, -12 + Math.sin(t * 8 + i * 0.5) * 2, 1, 3, '#ff795d')
  c.restore()
}

export type MoonSave = {
  x: number
  y: number
  stars: number
  collected?: number[]
  safe?: number
  facing?: number
  vx?: number
  vy?: number
}
export function moonGame() {
  const screen = document.createElement('canvas')
  screen.style.cssText =
    'position:absolute;inset:0;width:100%;height:100%;image-rendering:pixelated;pointer-events:none'
  screen.hidden = true
  document.getElementById('hud')!.append(screen)
  const c = screen.getContext('2d')!
  const held = new Set<string>(),
    collected = new Set<number>()
  let x = 82,
    y = 211,
    vx = 0,
    vy = 0,
    ground = 0,
    safe = 0,
    t = 0,
    cam = 0,
    buffer = 0,
    grace = 0,
    acc = 0
  let particles: {
    x: number
    y: number
    vx: number
    vy: number
    life: number
  }[] = []
  function clear() {
    held.clear()
    buffer = 0
  }
  function reset(save?: MoonSave) {
    clear()
    x = 82
    y = 211
    vx = vy = cam = ground = safe = grace = acc = 0
    facing = 1
    particles = []
    if (collected.size === gems.length) collected.clear()
    if (save && Number.isFinite(save.x) && Number.isFinite(save.y)) {
      x = save.x
      y = save.y
      vx = save.vx ?? 0
      vy = save.vy ?? 0
      facing = save.facing ?? 1
      ground = land.findIndex(
        ([a, b, w]) => x > a - 5 && x < a + w + 5 && y === b && vy === 0
      )
      safe = save.safe ?? Math.max(0, ground)
      // Earlier views stored only the count, in level traversal order.
      const ids =
        save.collected ??
        gems
          .map((_, i) => i)
          .sort((a, b) => gems[a][0] - gems[b][0])
          .slice(0, save.stars)
      collected.clear()
      for (const id of ids) if (gems[id]) collected.add(id)
    }
    screen.hidden = false
  }
  function key(code: string, down: boolean, repeat = false) {
    if (!down) {
      held.delete(code)
      return
    }
    if (repeat) return
    held.add(code)
    if (['Space', 'KeyW', 'ArrowUp'].includes(code)) buffer = 0.15
  }
  function step(dt: number) {
    t += dt
    const dir =
      Number(held.has('KeyD') || held.has('ArrowRight')) -
      Number(held.has('KeyA') || held.has('ArrowLeft'))
    vx += Math.max(-1200 * dt, Math.min(1200 * dt, dir * 150 - vx))
    grace = ground >= 0 ? 0.105 : grace - dt
    if (buffer > 0 && grace > 0) {
      vy = -290
      buffer = grace = 0
    }
    buffer -= dt
    x = Math.max(9, Math.min(end - 9, x + vx * dt))
    const old = y
    vy += 690 * dt
    y += vy * dt
    ground = -1
    land.forEach(([a, b, w], i) => {
      if (x > a - 5 && x < a + w + 5 && old <= b && y >= b && vy >= 0) {
        ground = i
        y = b
        vy = 0
        if (x >= a + 5 && x <= a + w - 5) safe = i
      }
    })
    if (y > 292) {
      const [a, b, w] = land[safe]
      x = a + w / 2
      y = b
      vx = vy = 0
      ground = safe
    }
    gems.forEach(([a, b], i) => {
      if (collected.has(i) || Math.hypot(a - x, b - y + 15) > 17) return
      collected.add(i)
      for (let j = 0; j < 12; j++)
        particles.push({
          x: a,
          y: b,
          vx: 65 * Math.sin(j * 2.4),
          vy: 65 * Math.cos(j * 2.4),
          life: 0.45,
        })
    })
    particles = particles.filter((p) => {
      p.x += p.vx * dt
      p.y += p.vy * dt
      p.vy += 160 * dt
      p.life -= dt
      return p.life > 0
    })
    return (x < 43 && y > 177) || (x > end - 43 && y > 173)
  }
  let facing = 1
  function frame(dt: number) {
    acc += dt
    while (acc >= 1 / 120) {
      acc -= 1 / 120
      if (step(1 / 120)) return true
    }
    const w = Math.max(
      1,
      Math.round((270 * screen.clientWidth) / (screen.clientHeight || 1))
    )
    if (screen.width !== w || screen.height !== 270) {
      screen.width = w
      screen.height = 270
    }
    cam = Math.max(0, Math.min(end - w, x - w * 0.39))
    sky(c, w, t, cam, w * 0.72 - cam * 0.045)
    c.save()
    c.translate(-Math.round(cam), 0)
    land.forEach(([a, b, l], i) => {
      if (a > cam + w + 20 || a + l < cam - 20) return
      island(c, a, b, l, i)
      if (l > 110) cottage(c, a + l - (i === 11 ? 169 : 31), b, t)
    })
    portal(c, 30, 211, t)
    portal(c, end - 30, 207, t)
    gems.forEach(([a, b], i) => {
      if (collected.has(i)) return
      const h = b + 2 * Math.sin(3 * t + i)
      oval(c, a, h, 9, 9, '#ffdf681e')
      oval(c, a, h, 6, 6, '#ffdf6844')
      star(c, a, h)
    })
    for (const p of particles) box(c, p.x, p.y, 2, 2, '#ffec93')
    if (Math.abs(vx) > 1) facing = Math.sign(vx)
    bunny(c, x, y, facing, Math.abs(vx) > 5, ground < 0, t)
    c.restore()
    box(c, 8, 8, 101, 17, ink)
    label(c, 'MOONVALE', 33, 13, 1, '#adffeb')
    box(c, 58, 11, 1, 11, '#65508e')
    star(c, 69, 16)
    label(c, collected.size + '/' + gems.length, 91, 13)
    const msg =
      collected.size === gems.length
        ? 'ALL STARS FOUND!'
        : w > 240
          ? 'A D  RUN   SPACE  JUMP   TAB  CHAT'
          : 'A D   SPACE   TAB'
    box(
      c,
      w / 2 - msg.length * 2.5 - 7,
      246,
      msg.length * 5 + 14,
      16,
      '#191534ed'
    )
    label(c, msg, w / 2, 251)
    return false
  }
  return {
    frame,
    key,
    clear,
    reset,
    screen,
    state: () => ({
      x,
      y,
      vx,
      vy,
      safe,
      facing,
      collected: [...collected],
      stars: collected.size,
      total: gems.length,
      portals: [30, end - 30],
    }),
  }
}
