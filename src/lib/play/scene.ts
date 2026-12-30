import { isArray, isRecord } from '@src/lib/utils'

type Vector = [number, number, number]
function value(n: unknown, fallback: number, min = -10000, max = 10000) {
  return typeof n === 'number' && Number.isFinite(n)
    ? Math.min(max, Math.max(min, n))
    : fallback
}
function vector(raw: unknown, fallback: Vector): Vector {
  if (!isArray(raw) || raw.length !== 3) return fallback
  return [
    value(raw[0], fallback[0]),
    value(raw[1], fallback[1]),
    value(raw[2], fallback[2]),
  ]
}
function hex(raw: unknown, fallback: string) {
  return typeof raw === 'string' && /^#[0-9a-f]{6}$/i.test(raw) ? raw : fallback
}
function text(raw: unknown, max = 128) {
  return typeof raw === 'string' ? raw.slice(0, max) : ''
}

const shapes = [
  'box',
  'sphere',
  'cylinder',
  'cone',
  'torus',
  'gem',
  'cad',
] as const
type Shape = (typeof shapes)[number]
function isShape(raw: unknown): raw is Shape {
  return shapes.some((shape) => shape === raw)
}

export function readScene(raw: unknown) {
  if (!isRecord(raw) || !isArray(raw.objects))
    return new Error('Return a scene with an objects array.')
  if (raw.objects.length > 450)
    return new Error('Use up to 450 objects per frame.')
  const objects = []
  let instances = 0
  for (const obj of raw.objects) {
    if (!isRecord(obj) || !isShape(obj.shape))
      return new Error('Unknown shape at objects[' + objects.length + '].')
    if (obj.shape === 'cad' && ++instances > 32)
      return new Error('Use up to 32 CAD instances per frame.')
    objects.push({
      shape: obj.shape,
      p: vector(obj.p, [0, 0, 0]),
      s: vector(obj.s, [1, 1, 1]),
      r: vector(obj.r, [0, 0, 0]),
      color: hex(obj.color, '#ffffff'),
      flat: obj.flat === true,
      opacity: value(obj.opacity, 1, 0, 1),
    })
  }
  const cam = isRecord(raw.camera) ? raw.camera : {}
  const light = isRecord(raw.light) ? raw.light : {}
  const actions = []
  if (isArray(raw.actions))
    for (const item of raw.actions.slice(0, 6)) {
      if (
        isRecord(item) &&
        typeof item.key === 'string' &&
        /^[A-Za-z][A-Za-z0-9]{0,28}$/.test(item.key)
      ) {
        actions.push({ key: item.key, label: text(item.label, 24) || item.key })
      }
    }
  const hud = []
  if (isArray(raw.hud))
    for (const line of raw.hud.slice(0, 48)) {
      if (!isRecord(line)) continue
      hud.push({
        text: text(line.text, 160),
        x: value(line.x, 50),
        y: value(line.y, 50),
        size: value(line.size, 20, 6, 128),
        weight: value(line.weight, 700, 100, 900),
        color: hex(line.color, '#ffffff'),
        bg: hex(line.bg, ''),
        align:
          line.align === 'left' || line.align === 'right'
            ? line.align
            : 'center',
      })
    }
  return {
    title: text(raw.title, 80) || 'Play',
    status: text(raw.status, 200),
    background: hex(raw.background, '#17192a'),
    camera: {
      eye: vector(cam.eye, [0, 6, 10]),
      target: vector(cam.target, [0, 0, 0]),
      height: value(cam.height, 0, 0.01, 10000),
      fov: value(cam.fov, 50, 5, 140),
    },
    light: {
      from: vector(light.from, [4, 9, 5]),
      power: value(light.power, 2, 0, 12),
      ambient: value(light.ambient, 1.6, 0, 12),
    },
    objects,
    actions,
    hud,
  }
}
export type SceneSpec = Exclude<ReturnType<typeof readScene>, Error>
