import { referenceLimits } from '@src/lib/playground/agentProtocol'

export function needsPlayerView(prompt: string, attachments = 0) {
  if (attachments >= referenceLimits.count) return false
  const text = prompt.toLowerCase().replaceAll('’', "'").replace(/\s+/g, ' ')
  if (
    /\b(?:without|skip|no|don't (?:send|share|capture)) (?:a |the |my )?(?:screenshot|game view|image)\b/.test(
      text
    )
  )
    return false
  return (
    /\b(?:can (?:you|u) see|what (?:do|can) (?:you|u) see|look here|right here|what(?:'s| is) here|in front of me)\b/.test(
      text
    ) ||
    /\b(?:(?:i(?:'m| am|m)|am i) (?:looking|pointing|aiming) at|my (?:screen|view)|this (?:view|spot)|on (?:the )?screen)\b/.test(
      text
    ) ||
    /\b(?:look at|check|use|capture|inspect) (?:the |my |a )?(?:current )?(?:game view|screen|screenshot)\b/.test(
      text
    )
  )
}

// Leave space for a full set of references, and strip file metadata by
// sending only decoded pixels. Preserve lossless details whenever possible.
const maxLength =
  Math.floor(
    Math.min(
      referenceLimits.each,
      referenceLimits.total / referenceLimits.count
    ) / 3
  ) * 4

export function isReferenceImage(value: string) {
  return (
    value.length <= maxLength && /^data:image\/(png|jpeg);base64,/.test(value)
  )
}

function encode(image: HTMLCanvasElement | ImageBitmap, compact = false) {
  const canvas = document.createElement('canvas')
  const scale = Math.min(
    1,
    (compact ? 1024 : 1280) / Math.max(image.width, image.height)
  )
  canvas.width = Math.max(1, Math.round(scale * image.width))
  canvas.height = Math.max(1, Math.round(scale * image.height))
  const context = canvas.getContext('2d')
  if (!context) return ''
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  if (!compact) {
    const png = canvas.toDataURL()
    if (isReferenceImage(png)) return png
  }
  context.globalCompositeOperation = 'destination-over'
  context.fillStyle = 'white'
  context.fillRect(0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', compact ? 0.84 : 0.9)
}

export async function referenceFromFile(file: File) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) return ''
  const image = await createImageBitmap(file)
  try {
    return encode(image)
  } finally {
    image.close()
  }
}

export function captureWorld(
  root: HTMLElement,
  supplied?: HTMLCanvasElement,
  compact = false
) {
  // A paused or multi-layer game can redraw into its own canvas on demand.
  if (supplied) return encode(supplied, compact)
  // A portal can layer another full-size canvas over the Three.js view.
  const canvases = Array.from(root.querySelectorAll('canvas'))
  const active =
    canvases.findLast(
      (el) =>
        el.clientWidth >= window.innerWidth * 0.9 &&
        el.clientHeight >= window.innerHeight * 0.9 &&
        el.checkVisibility({ visibilityProperty: true, opacityProperty: true })
    ) ??
    canvases.find(
      (el) =>
        el.id === 'world' &&
        el.clientWidth * el.clientHeight >=
          window.innerWidth * window.innerHeight * 0.6 &&
        el.checkVisibility({ visibilityProperty: true, opacityProperty: true })
    )
  return active ? encode(active, compact) : ''
}
