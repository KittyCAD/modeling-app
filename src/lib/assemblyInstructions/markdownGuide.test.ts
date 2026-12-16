import { expect, it } from 'vitest'
import {
  parseGuideIndex,
  parseStepMarkdown,
} from '@src/lib/assemblyInstructions/markdownGuide'

const metadata = '[Assembly](<../sub%20assembly/engine.kcl>)'

it('resolves ordered links and keeps guide prose', () => {
  const guide = parseGuideIndex(
    '# Engine\n\n' +
      metadata +
      '\n\nStart here.\n\n1. [Seat](steps/seat.md)\n2. [Fit](steps/fit.md)'
  )
  if (guide instanceof Error) throw guide
  expect(guide).toMatchObject({
    assembly: '../sub assembly/engine.kcl',
    steps: ['steps/seat.md', 'steps/fit.md'],
  })
  expect(guide.introduction).toContain('Start here.')
  expect(guide.introduction).not.toContain('steps/')
})

it.each([
  'steps/%2e%2e/other.md',
  'https://example.com/steps/x.md',
  '/x.md',
  'steps/a.md)\n2. [Repeated](steps/a.md',
])('rejects invalid step link %s', (path) => {
  expect(
    parseGuideIndex(metadata + '\n\n1. [step](' + path + ')')
  ).toBeInstanceOf(Error)
})

it('preserves ordinary Markdown and renders only standalone scene fences', () => {
  const text = '## Install\n\n````markdown\n```zoo-scene\nexample\n```\n````'
  const scene = '```zoo-scene\n{"parts":["pin"]}\n```'
  expect(
    parseStepMarkdown(
      [text, scene, 'Check **alignment**.', scene].join('\n\n'),
      'pin.md'
    )
  ).toEqual([
    { text },
    { scene: { parts: [{ part: 'pin' }] } },
    { text: 'Check **alignment**.' },
    { scene: { parts: [{ part: 'pin' }] } },
  ])
})

it.each(['```zoo-scene\n[\n```', '```zoo-scene\n{}\n```', '```zoo-scene\n{}'])(
  'locates invalid scene data in its step',
  (source) => {
    expect(parseStepMarkdown(source, 'steps/fit.md')).toMatchObject({
      message: expect.stringContaining('steps/fit.md'),
    })
  }
)
