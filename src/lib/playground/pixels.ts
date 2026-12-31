export type Pen = CanvasRenderingContext2D
export function box(
  c: Pen,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string
) {
  c.fillStyle = color
  c.fillRect(Math.round(x), Math.round(y), w, h)
}
export function oval(
  c: Pen,
  x: number,
  y: number,
  r: number,
  h: number,
  color: string
) {
  for (let i = -h; i <= h; i++) {
    const a = Math.round(r * Math.sqrt(1 - (i * i) / (h * h)))
    box(c, x - a, y + i, 2 * a + 1, 1, color)
  }
}
const letters: Record<string, string> = {
  A: '699f999',
  B: 'e99e99e',
  C: '7888887',
  D: 'e99999e',
  E: 'f88e88f',
  F: 'f88e888',
  G: '788b997',
  H: '999f999',
  I: 'e44444e',
  J: '7111196',
  K: '99aca99',
  L: '888888f',
  M: '9ff9999',
  N: '9ddb999',
  O: '6999996',
  P: 'e99e888',
  Q: '69999b7',
  R: 'e99ea99',
  S: '788611e',
  T: 'e444444',
  U: '9999996',
  V: '9999966',
  W: '9999ff9',
  X: '9966699',
  Y: '9996444',
  Z: 'f11248f',
  '0': '6999996',
  '1': '4c4444e',
  '2': '691248f',
  '3': 'e11611e',
  '4': '99f1111',
  '5': 'f88e11e',
  '6': '688e996',
  '7': 'f112444',
  '8': '6996996',
  '9': '6997116',
  '/': '1122448',
  '+': '004e400',
  '-': '000e000',
  '!': '4444404',
}
export function label(
  c: Pen,
  s: string,
  x: number,
  y: number,
  k = 1,
  color = '#fff6cd'
) {
  x = Math.round(x - ((s.length * 5 - 1) * k) / 2)
  for (const ch of s) {
    const glyph = letters[ch]
    if (glyph) {
      for (let j = 0; j < 7; j++) {
        for (let i = 0; i < 4; i++) {
          if (parseInt(glyph[j], 16) & (8 >> i)) {
            box(c, x + k * i, y + j * k, k, k, color)
          }
        }
      }
    }
    x += 5 * k
  }
}
export function star(c: Pen, x: number, y: number) {
  const pattern = [
    '....o....',
    '...oyo...',
    '...oyo...',
    'oooyyyooo',
    'oyywwyyyo',
    '.oyyyyyo.',
    '..oyyyo..',
    '.oyyoyyo.',
    '.ooo.ooo.',
  ]
  pattern.forEach((row, j) => {
    ;[...row].forEach((p, i) => {
      if (p !== '.') {
        box(
          c,
          x + i - 4,
          y + j - 4,
          1,
          1,
          p === 'o' ? '#b45553' : p === 'w' ? '#fffde1' : '#ffdc57'
        )
      }
    })
  })
}
export function sky(
  c: Pen,
  w: number,
  t: number,
  scroll: number,
  planetX: number
) {
  const g = c.createLinearGradient(0, 0, 0, 238)
  const colors = ['#100e35', '#292061', '#61469b', '#cd78a9', '#ffbc94']
  colors.forEach((v, i) => {
    g.addColorStop(i / 4, v)
  })
  c.fillStyle = g
  c.fillRect(0, 0, w, 270)
  for (let i = 0; i < w * 0.64; i++) {
    const x = (((i * 139.43 - scroll * 0.05) % (w + 6)) + w + 6) % (w + 6),
      y = (i * i * 7.31 + 11) % 174
    const b = Math.sin(t * 2 + i)
    box(c, x, y, 1, 1, b > 0 ? '#fff6cc' : '#baa7ec')
    if (i % 7 === 0 && b > -0.2) {
      box(c, x - 1, y, 3, 1, '#ffded8')
      box(c, x, y - 2, 1, 5, '#ffded8')
    }
  }
  const px = Math.round(planetX),
    py = 76
  for (let i = 3; i > 0; i--) {
    oval(c, px, py, 34 + i * 5, 34 + i * 5, '#fda8be0b')
  }
  function ring(front: boolean) {
    for (let i = -62; i <= 62; i++) {
      const y =
        py - i * 0.29 + (front ? 1 : -1) * 11 * Math.sqrt(1 - (i / 62) ** 2)
      box(c, px + i, y, 1, 4, front ? '#ffe6b2' : '#ef94ae')
      box(c, px + i, y + 6, 1, 1, '#ffc0b4')
    }
  }
  ring(false)
  oval(c, px, py, 34, 34, '#d66597')
  oval(c, px - 3, py - 3, 31, 31, '#ffac96')
  for (let j = -30; j < 25; j++) {
    const a = Math.floor(Math.sqrt(961 - j * j))
    if (j < -14 || (j >= -9 && j < -4) || (j > 6 && j < 10)) {
      box(
        c,
        px - 3 - a,
        py + j - 3,
        2 * a + 1,
        1,
        j < -18 ? '#ffe9b7' : '#ffca99'
      )
    }
  }
  ring(true)
  for (let i = 0; i < 3; i++) {
    const x = w - ((t * 72 + i * 173) % (w + 390))
    for (let j = 0; j < 14; j++) {
      box(
        c,
        x + j * 2,
        18 + i * 23 + (w - x) * 0.12 - j * 0.35,
        2,
        1,
        '#fff4d699'
      )
    }
  }
  for (let l = 0; l < 3; l++) {
    for (let x = 0; x < w; x += 2) {
      const u = x + scroll * (0.12 + l * 0.15) + l * 142
      const y = Math.round(
        155 +
          l * 31 +
          19 * Math.sin(u * 0.024) +
          9 * Math.sin(u * 0.053) +
          4 * Math.cos(u * 0.111)
      )
      box(c, x, y, 2, 270 - y, ['#985394', '#5d3e84', '#332861'][l])
      box(c, x, y, 2, 2, ['#ed91af', '#ad68a0', '#89579c'][l])
    }
  }
}
