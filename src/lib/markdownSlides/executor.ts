import { markdownLanguage } from '@codemirror/lang-markdown'
import { defineExecutorCapability } from '@src/lib/executors/registry/contract'
import { renderSafeMarkdown } from '@src/lib/markdown'
import { renderSlideEmbed } from '@src/lib/markdownSlides/embed'
import { markSlideBlocks } from '@src/lib/markdownSlides/slideBlocks'
import { highlightSlideCode } from '@src/lib/markdownSlides/highlight'

export interface SlideBlock {
  from: number
  to: number
}

export interface RenderedSlide extends SlideBlock {
  html: string
  blocks: readonly SlideBlock[]
}

function renderSlides(source: string): RenderedSlide[] {
  // CodeMirror's document positions count every line break as one character.
  const contents = source.replace(/\r\n?/g, '\n')
  const slides: RenderedSlide[] = []
  let start = 0
  let ranges: SlideBlock[] = []
  let references: string[] = []

  function finish(end: number) {
    const markdown = contents.slice(start, end)
    if (markdown.trim()) {
      slides.push({
        from: start,
        to: end,
        ...renderSlide(contents, markdown, ranges, references),
      })
    }
    ranges = []
    references = []
  }

  // Only top-level thematic breaks separate slides. The parser keeps
  // rules inside code, quotes, and lists with their surrounding content.
  for (
    let node = markdownLanguage.parser.parse(contents).topNode.firstChild;
    node;
    node = node.nextSibling
  ) {
    const block = contents.slice(node.from, node.to)
    if (node.name === 'HorizontalRule' && block.trim() === '---') {
      finish(node.from)
      start = node.to
    } else if (node.name === 'LinkReference') {
      references.push(block)
    } else {
      ranges.push({ from: node.from, to: node.to })
    }
  }

  finish(contents.length)
  return slides
}

function renderSlide(
  contents: string,
  markdown: string,
  ranges: readonly SlideBlock[],
  references: readonly string[]
): Pick<RenderedSlide, 'html' | 'blocks'> {
  const options = { projectDocument: true, highlight: highlightSlideCode }
  const html = renderSafeMarkdown(markdown, options)
  const referenceTail = references.length ? '\n\n' + references.join('\n') : ''
  const blocks: SlideBlock[] = []
  const annotated = markSlideBlocks(
    html,
    ranges,
    (range) => {
      const source = contents.slice(range.from, range.to)
      const embed = renderSlideEmbed(source)
      // Marked includes the trailing lines of an HTML block inside the paragraph
      // it emits for escaped HTML, including the lines just before a separator.
      const tail = embed
        ? (/^(?:[ \t]*\n)*/.exec(contents.slice(range.to))?.[0] ?? '')
        : referenceTail
      return {
        standalone: renderSafeMarkdown(source + tail, options).trim(),
        embed,
      }
    },
    blocks
  )
  return { html: annotated, blocks }
}

export const markdownSlidesCapability = defineExecutorCapability({
  id: 'markdown.slides.render',
  matches: '.md',
  execute: (contents: string) => ({ slides: renderSlides(contents) }),
})
