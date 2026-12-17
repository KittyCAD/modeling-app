import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PlaygroundArea } from '@src/lib/apiAccount/ApiPlayground'
import { RecipesArea } from '@src/lib/apiAccount/Recipes'
import {
  createPlaygrounds,
  type Playgrounds,
} from '@src/lib/apiAccount/playgrounds'

let targets: Playgrounds
const send = vi.fn<typeof fetch>()
vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    registry: {
      required: () => ({
        user: { value: { id: 'u' } },
        token: { value: 'never-print-this' },
      }),
      optional: () => ({
        canOpen: () => true,
        pendingActions: { value: new Set() },
      }),
      observe: () => ({
        value: [{ id: 'p', name: 'Bracket', localProjectPath: '/bracket' }],
      }),
    },
  }),
}))
vi.mock('@src/lib/kcClient', () => ({
  createKCClient: (token: string, _: unknown, opts: RequestInit) => ({
    token,
    baseUrl: 'https://api.example.test',
    fetch: (url: string, init: RequestInit) => send(url, { ...init, ...opts }),
  }),
}))
vi.mock('@src/lib/openWindow', () => ({
  openExternalBrowserIfDesktop: () => undefined,
}))
vi.mock('@src/lib/withBaseURL', () => ({
  withAPIBaseURL: () => 'https://api.example.test',
}))

beforeEach(() => {
  targets = createPlaygrounds()
  send.mockReset()
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL() {
        return 'blob:test'
      }
      static revokeObjectURL() {}
    }
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function setup(recipe: 'convert' | 'design' = 'convert') {
  render(
    <MemoryRouter>
      <RecipesArea targets={targets} />
      <PlaygroundArea targets={targets} />
    </MemoryRouter>
  )
  if (recipe === 'convert') click(/Convert STEP to STL/)
}
function click(name: string | RegExp) {
  fireEvent.click(screen.getByRole('button', { name }))
}

it('targets the focused copy, restores its neighbor on removal and never sends from selection', () => {
  setup()
  const second = render(<PlaygroundArea targets={targets} />)
  const [first, other] = screen.getAllByLabelText('Recipe')
  click(/Calculate mass/)
  expect(other).toHaveValue('mass')
  expect(first).toHaveValue('convert')
  fireEvent.focus(first)
  click(/Measure volume/)
  expect(first).toHaveValue('volume')
  expect(other).toHaveValue('mass')
  fireEvent.focus(other)
  second.unmount()
  expect(
    screen.getByRole('button', { name: /Measure volume/ })
  ).toHaveAttribute('aria-pressed', 'true')
  expect(send).not.toHaveBeenCalled()
})

it('preserves selected STEP bytes between recipes, checks density and generates matching code', async () => {
  setup()
  const file = new File(['a model'], 'original.stp')
  fireEvent.change(screen.getByLabelText('STEP file'), {
    target: { files: [file] },
  })
  click(/Calculate mass/)
  const density = screen.getByRole('spinbutton')
  fireEvent.change(density, { target: { value: '0' } })
  expect(screen.getByRole('button', { name: 'Run' })).toBeDisabled()
  fireEvent.change(density, { target: { value: '7850' } })
  const path =
    '/file/mass?src_format=step&material_density=7850&material_density_unit=kg%3Am3&output_unit=kg'
  for (const language of ['Python', 'TypeScript']) {
    click(language)
    const code = screen.getByRole('textbox', { name: language })
    expect(code).toHaveTextContent(path)
    expect(code).not.toHaveTextContent('never-print-this')
  }
  send.mockResolvedValueOnce(
    Response.json({
      id: 'job',
      status: 'completed',
      mass: 2,
      output_unit: 'kg',
    })
  )
  click('Run')
  expect(await screen.findByText('2 kg')).toBeVisible()
  expect(send.mock.calls[0][0]).toBe('https://api.example.test' + path)
  expect(send.mock.calls[0][1]?.body).toBe(file)
  expect(send.mock.calls[0][1]?.method).toBe('POST')
})

it('keeps the existing job after a failed or cancelled status check', async () => {
  setup()
  send.mockResolvedValueOnce(Response.json({ id: 'job', status: 'queued' }))
  send.mockResolvedValueOnce(new Response(null, { status: 429 }))
  send.mockReturnValueOnce(new Promise<Response>(() => {}))
  click('Run')
  fireEvent.click(await screen.findByRole('button', { name: 'Check status' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('429')
  click('Check status')
  click('Cancel')
  expect(send.mock.calls.map(([, init]) => init?.method)).toEqual([
    'POST',
    'GET',
    'GET',
  ])
  expect(screen.getByRole('button', { name: 'Check status' })).toBeEnabled()
  click('Start over')
  expect(screen.getByRole('button', { name: 'Run' })).toBeEnabled()
})

it('checks asynchronous status without reuploading and offers the returned STL for download', async () => {
  setup()
  const mesh =
    'solid part\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid part\n'
  send.mockResolvedValueOnce(Response.json({ id: 'job', status: 'queued' }))
  send.mockResolvedValueOnce(
    Response.json({
      id: 'job',
      status: 'completed',
      outputs: { 'part.stl': btoa(mesh) },
    })
  )
  click('Run')
  fireEvent.click(await screen.findByRole('button', { name: 'Check status' }))
  expect(await screen.findByText('STL ready')).toBeVisible()
  expect(send.mock.calls[1][0]).toBe(
    'https://api.example.test/async/operations/job'
  )
  expect(send.mock.calls[1][1]?.method).toBe('GET')
  expect(send.mock.calls[1][1]?.body).toBeUndefined()
  expect(
    await screen.findByRole('link', { name: 'Download STL' })
  ).toHaveAttribute('download', 'mount.stl')
  expect(screen.getByLabelText('response')).toHaveTextContent('bytes')
  expect(screen.getByText('STL response')).toBeVisible()
})

it('aborts a superseded request, reports failures and limits connection results to public fields', async () => {
  setup()
  send.mockReturnValueOnce(new Promise<Response>(() => {}))
  click('Run')
  click(/Check my connection/)
  expect(send.mock.calls[0][1]?.signal?.aborted).toBe(true)
  send.mockResolvedValueOnce(new Response('secret', { status: 403 }))
  click('Run')
  expect(await screen.findByRole('alert')).toHaveTextContent('403')
  send.mockResolvedValueOnce(
    Response.json({ id: 'abc', name: 'Zoo', email: 'private', token: 'hidden' })
  )
  click('Run')
  expect(await screen.findByText('Connected to Zoo')).toBeVisible()
  expect(screen.getByLabelText('response')).toHaveValue(
    JSON.stringify({ id: 'abc', name: 'Zoo' }, null, 2)
  )
  expect(send.mock.calls[2][1]?.body).toBeUndefined()
})

it('takes a task to Zookeeper as a draft and only exports KCL through the CLI', () => {
  setup()
  click(/automate this for 500 files/)
  fireEvent.change(screen.getByLabelText('Zookeeper project'), {
    target: { value: 'p' },
  })
  const href =
    screen.getByRole('link', { name: 'Open draft' }).getAttribute('href') ?? ''
  const url = new URL(href, 'http://localhost')
  expect(url.searchParams.get('workspace')).toBe('project')
  expect(url.searchParams.get('zookeeper-prompt')).toContain('500 files')
  expect(url.searchParams.get('zookeeper-prompt')).toContain(
    'Convert STEP to STL'
  )
  expect(href).not.toContain('never-print-this')
  click(/Generate and export KCL/)
  expect(screen.queryByRole('button', { name: 'Run' })).toBeNull()
  fireEvent.change(screen.getByLabelText('Output'), {
    target: { value: 'stl' },
  })
  expect(screen.getByLabelText('CLI command')).toHaveValue(
    'zoo kcl export --output-format=stl bracket.kcl .'
  )
  expect(send).not.toHaveBeenCalled()
})

it('rejects invalid files without uploading them and recovers with a fresh sample', async () => {
  setup()
  const invalid = new File(['model'], 'source.kcl')
  fireEvent.change(screen.getByLabelText('STEP file'), {
    target: { files: [invalid] },
  })
  expect(screen.getByRole('alert')).toHaveTextContent('STEP or STP')
  expect(screen.getByRole('button', { name: 'Run' })).toBeDisabled()
  click(/Measure volume/)
  expect(screen.getByRole('button', { name: 'Run' })).toBeDisabled()
  click('Use sample')
  expect(send).not.toHaveBeenCalled()
  send.mockResolvedValueOnce(
    Response.json({
      id: 'job',
      status: 'completed',
      volume: 5,
      output_unit: 'cm3',
    })
  )
  click('Run')
  expect(await screen.findByText('5 cm3')).toBeVisible()
  expect(send.mock.calls[0][0]).toBe(
    'https://api.example.test/file/volume?src_format=step&output_unit=cm3'
  )
})

it('rejects missing geometry and lets the user retry a failed conversion', async () => {
  setup()
  send.mockResolvedValueOnce(
    Response.json({ id: 'job', status: 'completed', outputs: {} })
  )
  click('Run')
  expect(await screen.findByRole('alert')).toHaveTextContent('No STL')
  expect(screen.queryByText('STL ready')).toBeNull()
  send.mockResolvedValueOnce(
    Response.json({ id: 'job2', status: 'failed', error: 'model data' })
  )
  click('Run')
  expect(await screen.findByRole('alert')).toHaveTextContent('valid solid')
})

it('shows all four paths together before opening a prompt or code sample', () => {
  setup('design')
  const actions = screen.getByRole('group', { name: 'Use this design' })
  for (const name of [
    'Share a web app',
    'AI assistant · Zoo MCP',
    'Automate with an SDK',
    'Export CAD files',
  ]) {
    expect(within(actions).getByRole('heading', { name })).toBeVisible()
  }
  for (const name of [
    'Codex or Claude prompt',
    'Python',
    'TypeScript',
    'Download STL',
  ]) {
    expect(within(actions).getByRole('button', { name })).toBeEnabled()
  }
  for (const name of [
    'Download web app',
    'Download DXF',
    'Set up MCP',
    '3D embed guide',
  ]) {
    expect(within(actions).getByRole('link', { name })).toBeVisible()
  }
  click('Python')
  expect(screen.getByLabelText('Python')).toBeVisible()
  expect(screen.getByLabelText('Bore')).not.toBeVisible()
  click('Back to design')
  expect(screen.getByLabelText('Bore')).toBeVisible()
  expect(send).not.toHaveBeenCalled()
})

it('hands the current dimensions to both assistants and SDKs without sending anything', () => {
  setup('design')
  expect(screen.getByText('205.9 g')).toBeVisible()
  expect(
    screen.getByRole('link', { name: 'Download web app' })
  ).toHaveAttribute('download', 'flange.html')
  fireEvent.change(screen.getByRole('slider', { name: 'Bolt holes' }), {
    target: { value: '7' },
  })
  fireEvent.change(screen.getByRole('combobox', { name: 'Material' }), {
    target: { value: 'Brass' },
  })
  expect(screen.getByText('642.2 g')).toBeVisible()
  click('Codex or Claude prompt')
  const prompt = screen.getByLabelText('MCP prompt')
  expect(prompt).toHaveTextContent('7 equally spaced')
  expect(prompt).toHaveTextContent('642.2 g')
  for (const name of ['Python', 'TypeScript']) {
    click(name)
    const code = screen.getByLabelText(name)
    expect(code).toHaveTextContent('8500')
    expect(code).toHaveTextContent('642.2')
    expect(code).not.toHaveTextContent('never-print-this')
  }
  click('Back to design')
  click(/family of sizes/)
  fireEvent.change(screen.getByLabelText('Zookeeper project'), {
    target: { value: 'p' },
  })
  function draft() {
    const link = screen.getByRole('link', { name: 'Open draft' })
    return new URL(
      link.getAttribute('href') ?? '',
      'http://localhost'
    ).searchParams.get('zookeeper-prompt')
  }
  expect(draft()).toContain('7 equally spaced')
  expect(draft()).toContain('brass')
  expect(draft()).not.toContain('never-print-this')
  click(/Check my connection/)
  expect(screen.queryByRole('link', { name: 'Open draft' })).toBeNull()
  click(/Build a configurator/)
  expect(screen.getByText('642.2 g')).toBeVisible()
  click('Reset')
  expect(draft()).toContain('6 equally spaced')
  expect(screen.getByText('205.9 g')).toBeVisible()
  expect(send).not.toHaveBeenCalled()
})

it('keeps part edits separate and drafts only for the focused Playground', () => {
  setup('design')
  const first = screen.getByRole('slider', { name: 'Bore' })
  fireEvent.change(first, { target: { value: '46' } })
  const other = render(<PlaygroundArea targets={targets} />)
  expect(targets.part?.bore).toBe(34)
  fireEvent.focus(first)
  expect(targets.part?.bore).toBe(46)
  fireEvent.focus(screen.getAllByRole('slider', { name: 'Bore' })[1])
  expect(targets.part?.bore).toBe(34)
  other.unmount()
  expect(targets.part?.bore).toBe(46)
})
