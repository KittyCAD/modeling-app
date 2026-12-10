import { escape } from '@ts-stack/markdown'
import { isDesktop } from '@src/lib/isDesktop'

const tldrawCanvas = 'https://examples.tldraw.com/persistence-key/full'

export function renderSlideEmbed(source: string): string | undefined {
  const iframe =
    /^<iframe((?:\s+[a-z]+=(?:"[^"]*"|'[^']*'))+)\s*>\s*<\/iframe>$/.exec(
      source.trim()
    )
  if (!iframe) return
  const attributes = new Map(
    [...iframe[1].matchAll(/([a-z]+)=(?:"([^"]*)"|'([^']*)')/g)].map(
      ([, name, doubleQuoted, singleQuoted]) => [
        name,
        doubleQuoted ?? singleQuoted,
      ]
    )
  )
  if (attributes.get('src') !== tldrawCanvas) return
  const title = escape(
    attributes.get('title') || 'Editable tldraw canvas',
    true
  )
  if (isDesktop()) {
    return `<p><a data-safe-link href="${tldrawCanvas}" target="_blank" rel="noopener noreferrer">Open ${title}</a></p>`
  }
  const width = frameSize(attributes.get('width'), 880)
  const height = frameSize(attributes.get('height'), 500)
  // Use the provider's origin for its IndexedDB store. The frame cannot open a
  // popup, navigate the top-level page, or grant itself additional permissions.
  return `<iframe data-slide-embed src="${tldrawCanvas}" title="${title}" width="${width}" height="${height}" sandbox="allow-scripts allow-same-origin" referrerpolicy="no-referrer"></iframe>`
}

function frameSize(value: string | undefined, fallback: number) {
  return value && /^\d{1,4}$/.test(value)
    ? Math.max(160, Math.min(1920, Number(value)))
    : fallback
}
