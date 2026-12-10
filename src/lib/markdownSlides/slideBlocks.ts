import type { SlideBlock } from '@src/lib/markdownSlides/executor'

/** Attach source ranges only where a block's rendering matches the complete slide. */
export function markSlideBlocks(
  html: string,
  ranges: readonly SlideBlock[],
  render: (range: SlideBlock) => { standalone: string; embed?: string },
  blocks: SlideBlock[]
): string {
  const annotated: string[] = []
  let remaining = html
  for (const range of ranges) {
    const { standalone, embed } = render(range)
    const next = remaining.trimStart()
    if (!next.startsWith(standalone)) break
    const opening = /^<(h[1-6]|p|ul|ol|blockquote|pre|table)(?=[ >])/.exec(
      standalone
    )
    let markup = embed ?? standalone
    if (!embed && opening && standalone.endsWith(`</${opening[1]}>`)) {
      markup = standalone.replace(
        opening[0],
        `$& data-slide-block="${blocks.length}"`
      )
      blocks.push(range)
    }
    annotated.push(remaining.slice(0, remaining.length - next.length), markup)
    remaining = next.slice(standalone.length)
  }
  return annotated.join('') + remaining
}
