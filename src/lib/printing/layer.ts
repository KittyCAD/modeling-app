import { features, type Paths, stride } from '@src/lib/printing/toolpaths'

// Preserve the original, one-based layer numbers when matching a subset.
// A layer can contain several kinds of deposition simultaneously.
export function layerNumbers(
  layers: Pick<Paths['layers'][number], 'kinds'>[],
  kind?: number
) {
  return layers.flatMap(({ kinds }, i) =>
    kind === undefined || (kinds & (1 << kind)) !== 0 ? [i + 1] : []
  )
}

// A single top-down layer stays usable on systems without WebGL. Draw the
// original positions and line widths, using one scale for the whole plate.
export function drawLayer(
  canvas: HTMLCanvasElement,
  paths: Paths,
  layer: number,
  hidden: number[]
) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return false
  const ratio = Math.min(devicePixelRatio, 2)
  const width = canvas.clientWidth
  const height = canvas.clientHeight
  canvas.width = Math.max(1, width * ratio)
  canvas.height = Math.max(1, height * ratio)
  const [left, front, right, back] = paths.bounds
  const scale = Math.max(
    0.1,
    Math.min(
      (width - 48) / (right - left + 2),
      (height - 130) / (back - front + 2)
    )
  )
  ctx.scale(ratio, ratio)
  ctx.translate(width / 2, height / 2 - 5)
  ctx.scale(scale, -scale)
  ctx.translate(-(left + right) / 2, -(front + back) / 2)
  ctx.lineCap = 'round'
  const { segments, layers } = paths
  const first = layers[layer - 2]?.end ?? 0
  const end = layers[layer - 1].end
  for (let i = first * stride; i < end * stride; i += stride) {
    const kind = segments[i + 7]
    if (hidden.includes(kind)) continue
    ctx.strokeStyle = features[kind].color
    ctx.lineWidth = Math.max(segments[i + 5], 0.9 / scale)
    ctx.beginPath()
    ctx.moveTo(segments[i], segments[i + 1])
    ctx.lineTo(segments[i + 2], segments[i + 3])
    ctx.stroke()
  }
  return true
}
