import { markdownLanguage } from '@codemirror/lang-markdown'
import { escape } from '@ts-stack/markdown'
import { renderSafeMarkdown } from '@src/lib/markdown'
import { renderSlideEmbed } from '@src/lib/markdownSlides/embed'
import { highlightSlideCode } from '@src/lib/markdownSlides/highlight'
import type {
  RenderedSlide,
  SlideBlock,
} from '@src/lib/markdownSlides/executor'
import { markSlideBlocks } from '@src/lib/markdownSlides/slideBlocks'

const options = {
  allowImages: 'project' as const,
  projectDocument: true,
  highlight: highlightSlideCode,
}

/** Format a document range chosen by a community plugin in the host canvas. */
export function renderPresentationMarkdown(markdown: string): string {
  return renderPresentationBlock(markdown).html
}

export function renderEditablePresentationMarkdown(
  markdown: string,
  offset: number
): RenderedSlide {
  return renderPresentationBlock(markdown, offset)
}

function renderPresentationBlock(
  markdown: string,
  offset?: number
): RenderedSlide {
  const parts: string[] = []
  const blocks: SlideBlock[] = []
  let ranges: SlideBlock[] = []
  let references: string[] = []
  let start = 0
  const origin = offset ?? 0
  function append(end: number) {
    const html = renderSafeMarkdown(markdown.slice(start, end), options)
    const referenceTail = references.length
      ? '\n\n' + references.join('\n')
      : ''
    parts.push(
      offset === undefined
        ? html
        : markSlideBlocks(
            html,
            ranges,
            ({ from, to }) => ({
              standalone: renderSafeMarkdown(
                markdown.slice(from - origin, to - origin) + referenceTail,
                options
              ).trim(),
            }),
            blocks
          )
    )
    ranges = []
    references = []
  }
  for (
    let node = markdownLanguage.parser.parse(markdown).topNode.firstChild;
    node;
    node = node.nextSibling
  ) {
    const source = markdown.slice(node.from, node.to)
    const embed =
      node.name === 'HTMLBlock'
        ? renderSlideEmbed(source)
        : node.name === 'Paragraph'
          ? renderWikiImage(source)
          : undefined
    if (embed) {
      append(node.from)
      parts.push(embed)
      start = node.to
    } else if (offset !== undefined) {
      if (node.name === 'LinkReference') references.push(source)
      else ranges.push({ from: origin + node.from, to: origin + node.to })
    }
  }
  append(markdown.length)
  return {
    html: parts.join(''),
    blocks,
    from: origin,
    to: origin + markdown.length,
  }
}

function renderWikiImage(source: string): string | undefined {
  const match = /^!\[\[([^\[\]|\r\n]+)\]\]$/.exec(source.trim())
  if (!match) return
  const filename = match[1]
  return `<p><img data-project-image="${encodeURIComponent(filename)}" alt="${escape(filename, true)}"></p>`
}
