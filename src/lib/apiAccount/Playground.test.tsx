import { cleanup, fireEvent, render, screen } from '@testing-library/react'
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

function setup() {
  render(
    <MemoryRouter>
      <RecipesArea targets={targets} />
      <PlaygroundArea targets={targets} />
    </MemoryRouter>
  )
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
