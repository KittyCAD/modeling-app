import { describe, expect, it } from 'vitest'
import { markdownSlidesCapability } from '@src/lib/markdownSlides/executor'
import { renderPresentationMarkdown } from '@src/lib/markdownSlides/presentationMarkdown'

function parseSlide(source: string) {
  const template = document.createElement('template')
  template.innerHTML = markdownSlidesCapability.execute(source).slides[0].html
  return template.content
}

describe('slide rendering', () => {
  it('highlights TypeScript while preserving escaped text in code blocks', () => {
    const source = 'const f = () => "<img src=x>";'
    const content = parseSlide(`\`\`\`ts\n${source}\n\`\`\``)
    expect(content.querySelector('code')?.textContent).toBe(source + '\n')
    expect(content.querySelector('.keyword')?.textContent).toBe('const')
    expect(content.querySelector('.string')?.textContent).toBe('"<img src=x>"')
    expect(content.querySelector('img')).toBeNull()
  })

  it.each([
    ['built-in slides', parseSlide],
    [
      'community slides',
      (source: string) => {
        const template = document.createElement('template')
        template.innerHTML = renderPresentationMarkdown(source)
        return template.content
      },
    ],
  ] as const)('sets host-owned tldraw frame attributes in %s', (_, parse) => {
    const content = parse(
      '## Live sketch\n\n<iframe src="https://examples.tldraw.com/persistence-key/full" title="Sketch" width="880" height="500" allow="camera" onload="ignored()"></iframe>\n\n---\n\n## Following slide'
    )
    const frame = content.querySelector('iframe')
    expect(frame).toHaveAttribute('title', 'Sketch')
    expect(frame).toHaveAttribute('sandbox', 'allow-scripts allow-same-origin')
    expect(frame).not.toHaveAttribute('allow')
    expect(frame).not.toHaveAttribute('onload')
    expect(
      parse('<iframe src="https://example.com"></iframe>').querySelector(
        'iframe'
      )
    ).toBeNull()
  })
})
