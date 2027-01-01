import { effect } from '@preact/signals-core'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import {
  AreaPortal,
  AreaSlot,
  createAreaPlacement,
} from '@src/lib/workspaces/AreaPlacement'
import { area as presetArea } from '@src/lib/workspaces/presets'
import { Registry, slot } from 'plankton'
import { afterEach, expect, it } from 'vitest'
import docs from '@src/lib/docs/registry'
import Docs from '@src/lib/docs/Docs'
import { byPath, pages, searchDocs } from '@src/lib/docs/catalog'
import { searchDocumentation } from '@src/lib/docs/command'
import { markdownToPlainText } from '@src/lib/markdown'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import { ClientCommandError } from '@src/lib/zookeeper/clientCommands'

afterEach(cleanup)

it('registers Docs independently of any project and releases it on removal', async ({
  onTestFinished,
}) => {
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  const features = slot([docs])
  await registry.configure([features])
  const contributions = () =>
    registry.get(workspaceAreasFacet).filter((area) => area.id === 'docs')
  expect(contributions()).toMatchObject([{ label: 'Docs', scope: 'global' }])
  await registry.replace(features, [])
  expect(contributions()).toEqual([])
  await registry.replace(features, [docs])
  expect(contributions()).toHaveLength(1)
})

it.each([
  [
    'Zoo Design Studio Getting Started',
    '/docs/zoo-design-studio/getting-started',
  ],
  ['KCL language Enums', '/docs/kcl-lang/enums'],
  [
    'KCL standard library extrude',
    '/docs/kcl-std/functions/std-sketch-extrude',
  ],
])('ranks the exact topic and title first for %s', (query, path) => {
  expect(searchDocs(query)[0].path).toBe(path)
})

it('finds article text as well as titles and ranks exact matches above mentions', () => {
  expect(searchDocs('  EXTRUDE   solid ')[0].title).toBe('Extrude Solid')
  expect(searchDocs('zoo auth login')[0].path).toBe(
    '/docs/developer-tools/cli/manual/zoo_auth_login'
  )
  expect(
    searchDocs('with-token').some((page) => page.title === 'zoo auth login')
  ).toBe(true)
  expect(searchDocs('How do I extrude a solid?')[0].title).toBe('Extrude Solid')
  expect(searchDocs('std::sketch::extrude')[0].title).toBe('extrude')
  expect(searchDocs('extrude')[0].path).toBe(
    '/docs/kcl-std/functions/std-sketch-extrude'
  )
  expect(searchDocs('What can I make with Zoo Manufacturing?')[0].path).toMatch(
    /^\/docs\/faq#faq-/
  )
  expect(pages.some((page) => page.body.includes('{{pricing.'))).toBe(false)
  expect(new Set(pages.map((p) => p.path)).size).toBe(pages.length)
})

it.each([
  [
    'How does Zoo protect our IP and use our data for AI training?',
    '/docs/faq#faq-security-privacy-deployment-how-is-our-ip-protected-and-will-our-data-train-anyone-elses-model',
  ],
  [
    'How long do Agent API calls take?',
    '/docs/faq#faq-zoo-agent-api-how-long-do-agent-api-calls-take',
  ],
])('links "%s" to its FAQ on zoo.dev', (title, path) => {
  expect(searchDocs(title).filter((hit) => hit.title === title)).toMatchObject([
    { path },
  ])
})

it.each([
  '/docs/faq#faq-zoo-pricing-how-much-api-usage-is-included',
  '/docs/faq#faq-pricing-how-much-api-usage-is-included',
])('links %s to the plan comparison', (path) => {
  expect(byPath.get(path)?.body).toContain(
    '](https://zoo.dev/zoo-pricing#compare-plans)'
  )
})

it('keeps the bundled search text in sync with each article', () => {
  for (const page of pages) {
    expect(page.text, page.path).toBe(
      markdownToPlainText(page.body).replace(/\s+/g, ' ')
    )
  }
})

it('keeps author comments out of supported format sections', () => {
  const note = /^## Supported (?:Import|Export) Formats\s+\{\/\*/m
  expect(pages.filter((p) => note.test(p.body)).map((p) => p.path)).toEqual([])
})

it('preserves identifiers and type unions in search excerpts', () => {
  const cli = searchDocs('ZOO_API_TOKEN').find(
    (hit) => hit.path === '/docs/developer-tools/cli/manual/zoo'
  )
  expect(cli).toMatchObject({
    excerpt: expect.stringContaining('ZOO_API_TOKEN'),
  })
  expect(searchDocs('extrude')[0].excerpt).toContain('Sketch | Face')
})

it('gives Zookeeper bounded, paged citations with no raw document payload', async () => {
  const first = await searchDocumentation({ query: 'sketch' })
  if (first instanceof Error) throw first
  expect(first.results.length).toBeGreaterThan(0)
  expect(first.next_offset).toBe(first.results.length)
  const second = await searchDocumentation({
    query: 'sketch',
    offset: first.next_offset,
  })
  if (second instanceof Error) throw second
  const urls = first.results.map((result) => result.url)
  for (const hit of first.results) {
    expect(hit.url).toMatch(/^https:\/\/zoo\.dev\/docs\//)
    expect(hit.excerpt.length).toBeLessThanOrEqual(500)
    expect(hit).not.toHaveProperty('body')
    expect(hit).not.toHaveProperty('text')
  }
  expect(second.results.every((result) => !urls.includes(result.url))).toBe(
    true
  )
  expect(
    await searchDocumentation({ query: 'no-such-page-xyzzy' })
  ).toMatchObject({ results: [] })
  for (const args of [
    {},
    { query: ' ' },
    { query: 'x'.repeat(301) },
    { query: 'design', offset: -1 },
    { query: 'design', offset: 1.5 },
    { query: 'design', url: 'https://example.org' },
  ]) {
    expect(await searchDocumentation(args)).toBeInstanceOf(ClientCommandError)
  }
})

it('distinguishes same-title FAQ results by their visible summaries', () => {
  render(<Docs />)
  const name = 'How much API usage is included?'
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: name } })
  const results = screen.getAllByRole('button', { name })
  for (const summary of ['API Pricing', 'Pricing']) {
    const result = results.find((row) => within(row).queryByText(summary))
    expect(result).toHaveAccessibleDescription(summary)
  }
})

it('keeps searches independent and opens linked articles in the same pane', () => {
  render(
    <>
      <section aria-label="First">
        <Docs />
      </section>
      <section aria-label="Second">
        <Docs />
      </section>
    </>
  )
  const panel = within(screen.getByRole('region', { name: 'First' }))
  const field = panel.getByRole('searchbox')
  fireEvent.change(field, { target: { value: 'extrude surface' } })
  fireEvent.click(panel.getByRole('button', { name: 'Extrude Surface' }))
  expect(panel.getByRole('heading', { name: 'Extrude Surface' })).toBeVisible()
  const intro = panel.getByText(/Use the same Extrude tool/)
  expect(intro.querySelector('br')).toBeNull()
  fireEvent.click(panel.getAllByRole('link', { name: 'Extrude Solid' })[0])
  expect(panel.getByRole('heading', { name: 'Extrude Solid' })).toBeVisible()
  expect(
    panel.getByRole('img', { name: /Extrude Solid tool overview/ })
  ).toHaveAttribute(
    'src',
    expect.stringMatching(/^https:\/\/zoo.dev\/documentation-assets\//)
  )
  expect(
    within(screen.getByRole('region', { name: 'Second' })).getByRole(
      'searchbox'
    )
  ).toHaveValue('')
  fireEvent.click(panel.getByRole('button', { name: 'Back' }))
  expect(panel.getByRole('heading', { name: 'Extrude Surface' })).toBeVisible()
  fireEvent.click(panel.getByRole('button', { name: 'Back' }))
  expect(panel.getByRole('searchbox')).toHaveValue('extrude surface')
  fireEvent.change(panel.getByRole('searchbox'), {
    target: { value: 'absent-query-xyzzy' },
  })
  expect(panel.getByText(/No results/)).toBeVisible()
})

it('sends an article to the focused reader and leaves other copies alone', async ({
  onTestFinished,
}) => {
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  await registry.configure([docs])
  const area = registry
    .get(workspaceAreasFacet)
    .find((area) => area.id === 'docs')
  if (area?.scope !== 'global') throw new Error('Missing Docs area')
  const action = area.zookeeper?.actions?.find((action) => action.id === 'open')
  if (!action) throw new Error('Missing open action')
  let ready: boolean | undefined
  onTestFinished(
    effect(() => {
      ready = action.ready?.(undefined)
    })
  )
  expect(ready).toBe(false)
  const { Component } = area
  const { unmount } = render(
    <>
      <Component />
      <Component />
    </>
  )
  const [first, second] = await screen.findAllByRole('searchbox')
  await waitFor(() => expect(ready).toBe(true))
  fireEvent.change(first, { target: { value: 'sketch' } })
  second.focus()
  const url = 'https://zoo.dev/docs/kcl-lang/sketches'
  expect(action.run(undefined, url, () => false)).toBeInstanceOf(Error)
  expect(screen.queryByRole('article')).toBeNull()
  act(() => {
    expect(action.run(undefined, url, () => true)).toBeUndefined()
  })
  expect(
    screen.getByRole('article', { name: 'Sketch Blocks and Constraints' })
  ).toBeVisible()
  expect(first).toHaveValue('sketch')
  act(() => {
    expect(action.run(undefined, '', () => true)).toBeUndefined()
  })
  expect(
    screen.getAllByRole('heading', { name: 'Browse by topic' })
  ).toHaveLength(1)
  unmount()
  expect(ready).toBe(false)
})

it('keeps the open article and Back history when another slot changes', async ({
  onTestFinished,
}) => {
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  const other = slot([])
  await registry.configure([docs, other])
  function reader() {
    const area = registry
      .get(workspaceAreasFacet)
      .find((item) => item.id === 'docs')
    if (area?.scope !== 'global') throw new Error('Missing Docs area')
    return <area.Component />
  }
  const { rerender } = render(reader())
  fireEvent.change(await screen.findByRole('searchbox'), {
    target: { value: 'extrude solid' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Extrude Solid' }))
  await registry.replace(other, [slot([])])
  rerender(reader())
  expect(screen.getByRole('article', { name: 'Extrude Solid' })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Back' }))
  expect(screen.getByRole('searchbox')).toHaveValue('extrude solid')
})

it('restores Docs history only for the same tab and area', async ({
  onTestFinished,
}) => {
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  await registry.configure([docs])
  const area = registry.get(workspaceAreasFacet)[0]
  if (area.scope !== 'global') throw new Error('Missing Docs area')
  const first = { get: () => presetArea('left', 'global', 'docs') }
  const second = { ...first }
  const reader = (arrangement: typeof first, id = 'left') => (
    <area.Component placement={{ arrangement, id }} />
  )
  const { rerender } = render(reader(first))
  fireEvent.change(await screen.findByRole('searchbox'), {
    target: { value: 'extrude solid' },
  })
  fireEvent.click(await screen.findByRole('button', { name: 'Extrude Solid' }))
  rerender(<></>)
  rerender(reader(second))
  expect(screen.getByRole('heading', { name: 'Browse by topic' })).toBeVisible()
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'fillet' },
  })
  rerender(reader(first, 'right'))
  expect(screen.getByRole('searchbox')).toHaveValue('')
  rerender(reader(first))
  expect(screen.getByRole('article', { name: 'Extrude Solid' })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Back' }))
  expect(screen.getByRole('searchbox')).toHaveValue('extrude solid')
  rerender(reader(second))
  expect(screen.getByRole('searchbox')).toHaveValue('fillet')
})

it('signals readiness after a cached reader attaches and on each reveal', async ({
  onTestFinished,
}) => {
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  await registry.configure([docs])
  const area = registry.get(workspaceAreasFacet)[0]
  if (area.scope !== 'global') throw new Error('Missing Docs area')
  const { Component } = area
  const warm = render(<Component />)
  await screen.findByRole('searchbox')
  warm.unmount()
  const action = area.zookeeper?.actions?.find((action) => action.id === 'open')
  let ready: boolean | undefined
  onTestFinished(
    effect(() => {
      ready = action?.ready?.(undefined)
    })
  )
  const placement = createAreaPlacement()
  const portal = (visible: boolean) => (
    <>
      {visible && <AreaSlot id="reader" placement={placement} />}
      <AreaPortal id="reader" placement={placement} visible={visible}>
        <Component />
      </AreaPortal>
    </>
  )
  const { rerender, unmount } = render(portal(true))
  expect(ready).toBe(true)
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'sketch' },
  })
  rerender(portal(false))
  expect(ready).toBe(false)
  rerender(portal(true))
  expect(ready).toBe(true)
  expect(screen.getByRole('searchbox')).toHaveValue('sketch')
  unmount()
  expect(ready).toBe(false)
})

it('edits one search entry and restores the previous topic when cleared', () => {
  render(<Docs />)
  fireEvent.click(screen.getByRole('button', { name: /CLI manual/ }))
  const field = screen.getByRole('searchbox')
  for (const value of ['sk', 'sketch', ''])
    fireEvent.change(field, { target: { value } })
  expect(screen.getByRole('heading', { name: 'CLI manual' })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Back' }))
  expect(screen.getByRole('heading', { name: 'Browse by topic' })).toBeVisible()
})

it('returns keyboard focus to the exact Docs result on Back', () => {
  render(<Docs />)
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'Modeling' },
  })
  const results = () => screen.getAllByRole('button', { name: 'Modeling' })
  const back = screen.getByRole('button', { name: 'Back' })
  fireEvent.click(results()[1])
  back.focus()
  fireEvent.click(back, { detail: 0 })
  expect(results()[1]).toHaveFocus()

  fireEvent.click(results()[0])
  back.focus()
  fireEvent.click(back, { detail: 1 })
  expect(back).toHaveFocus()
})
