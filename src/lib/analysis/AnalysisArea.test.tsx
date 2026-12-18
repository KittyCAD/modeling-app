import type { Exchange } from '@src/lib/zookeeper/zookeeperManagerMachine'
import type { MlCopilotFile, UserOrgInfo } from '@kittycad/lib'
import { signal } from '@preact/signals-core'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { Registry, slot } from 'plankton'
import type { ContextType } from 'react'
import { Mesh, WebGLRenderer } from 'three'
import { afterEach, expect, it, vi } from 'vitest'
import { createRunHistory } from '@src/lib/analysis/runs'
import AnalysisArea from '@src/lib/analysis/AnalysisArea'
import { showAnalysis } from '@src/lib/analysis/AnalysisShortcut'
import analysis from '@src/lib/analysis/registry'
import { reportSummary } from '@src/lib/analysis/summary'
import * as pdf from '@src/lib/analysis/pdf'
import * as browser from '@src/lib/browserSaveFile'
import { deliveredResults, reportPlots } from '@src/lib/analysis/reports'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { leaves } from '@src/lib/workspaces/layout'
import {
  area,
  designLayout,
  recentChats,
  designTools,
  modeling,
} from '@src/lib/workspaces/presets'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import { ProjectZookeeperContext } from '@src/lib/zookeeper/components/ProjectZookeeperContext'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import { EmptyAnalysis } from '@src/lib/analysis/EmptyAnalysis'
import { withSiteBaseURL } from '@src/lib/withBaseURL'

const subscription = vi.hoisted(() => vi.fn())
vi.mock(import('@kittycad/lib'), async (original) => {
  const sdk = await original()
  return {
    ...sdk,
    payments: { ...sdk.payments, get_user_subscription: subscription },
  }
})
vi.mock('@src/lib/kcClient', () => ({ createKCClient: () => ({}) }))

vi.mock('@src/lib/boot', () => ({}))
vi.mock('@src/lib/wasm_lib_wrapper', () => ({}))
vi.mock('@src/lib/fs-zds', async () => ({
  default: (await import('node:path')).posix,
}))

afterEach(() => {
  cleanup()
  subscription.mockReset()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('reveals saved results without adding a chat pane or changing other Design panes', async () => {
  const registry = new Registry()
  const extensions = slot([])
  await registry.configure([extensions])
  const areas = registry.observe(workspaceAreasFacet)
  const buttons = registry.observe(appHeaderEndItemsFacet)
  await registry.replace(extensions, analysis)
  expect(areas.value).toMatchObject([
    { id: 'analysis', scope: 'project' },
    { id: 'home.analysis', scope: 'global', fallbackFor: 'analysis' },
  ])
  expect(buttons.value).toMatchObject([{ id: 'analysis.open' }])
  const design = designLayout('file')
  const opened = showAnalysis(design)
  expect(leaves(opened).slice(-4)).toEqual([
    area('analysis', 'project'),
    area('factory.make', 'project', 'factory.make', true),
    recentChats,
    area('ttc', 'project'),
  ])
  expect(showAnalysis(opened)).toBe(opened)
  const chat = area('ttc', 'project')
  const make = area('factory.make', 'project')
  expect(
    showAnalysis({
      kind: 'split',
      id: 'design',
      direction: 'horizontal',
      sizes: [45, 55],
      children: [make, chat],
    })
  ).toMatchObject({
    direction: 'horizontal',
    children: [
      { direction: 'vertical', children: [{ areaId: 'analysis' }, make] },
      chat,
    ],
  })
  expect(showAnalysis(chat)).toMatchObject({
    direction: 'horizontal',
    children: [{ areaId: 'analysis' }, chat],
  })
  const stack = designTools()
  expect(leaves(showAnalysis(stack))).toEqual([
    area('analysis', 'project'),
    area('factory.make', 'project', 'factory.make', true),
  ])
  expect(showAnalysis(make)).toMatchObject({
    direction: 'vertical',
    children: [{ areaId: 'analysis' }, make],
  })
  const layout = showAnalysis(modeling)
  expect(showAnalysis(layout)).toBe(layout)
  expect(leaves(layout).filter((item) => item.areaId !== 'analysis')).toEqual(
    leaves(modeling)
  )
  expect(
    leaves(layout)
      .slice(-2)
      .map((item) => item.areaId)
  ).toEqual(['analysis', 'ttc'])
  await registry.replace(extensions, [])
  expect(areas.value).toEqual([])
  expect(buttons.value).toEqual([])
  await registry.replace(extensions, analysis)
  expect(areas.value).toMatchObject([
    { id: 'analysis', scope: 'project' },
    { id: 'home.analysis', scope: 'global', fallbackFor: 'analysis' },
  ])
  await registry.dispose()
})

const job = 'ac02ce4e-b3b4-46f2-a496-1d3afe9a3089'
const folder = '/Bracket/analysis/' + job + '/'
const png = [137, 80, 78, 71, 13, 10, 26, 10]
const plot: MlCopilotFile = {
  name: 'stress.png',
  mimetype: 'image/png',
  data: png,
  metadata: { execution_job_id: job },
}
const conversation = (...files: MlCopilotFile[]) => [
  { responses: [{ files: { files } }], deltasAggregated: '' },
]

it('resolves replay references for this job only and includes omitted plots once', () => {
  const ref = { prompt_id: 'p', seq: 7, index: 0 }
  const files = conversation(
    { ...plot, attachment_ref: ref, data: [] },
    { ...plot, name: 'other.png', metadata: { execution_job_id: 'other' } },
    { ...plot, name: '../unsafe.png' },
    { ...plot, name: 'input.png', metadata: undefined },
    { ...plot, name: 'disp.png' }
  )
  const { plots } = deliveredResults(job, files, {
    'p:7:0': { status: 'loaded', file: plot },
  })
  expect(plots.get('stress.png')?.file.data).toEqual(png)
  expect(
    reportPlots(
      '![Stress](stress.png)\n![Repeat](stress.png)\n![x](../outside.png)\n![y](https://bad.example/x.png)',
      plots.keys()
    )
  ).toEqual([
    { name: 'stress.png', caption: 'Stress' },
    { name: 'disp.png', caption: 'disp.png' },
  ])
})

it('pairs replayed meshes with the solver run and keeps them out of PDF plots', () => {
  const mesh = {
    ...plot,
    name: 'von_mises.obj',
    mimetype: 'model/obj',
    data: [10, 20],
  }
  const ref = { prompt_id: 'p', seq: 7, index: 3 }
  const files = conversation(
    plot,
    { ...mesh, data: [], attachment_ref: ref },
    {
      ...mesh,
      name: 'displacement.obj',
      metadata: { execution_job_id: 'other' },
    },
    { ...mesh, name: 'fields.vtu', mimetype: 'application/octet-stream' },
    { ...mesh, name: 'part.obj' }
  )
  const { plots, meshes } = deliveredResults(job, files, {
    'p:7:3': { status: 'loaded', file: mesh },
  })
  expect([...plots.keys()]).toEqual(['stress.png'])
  expect([...meshes.keys()]).toEqual(['von_mises.obj', 'fields.vtu'])
  expect(meshes.get('von_mises.obj')?.file.data).toEqual(mesh.data)
  const invalid = deliveredResults(job, files, {
    'p:7:3': {
      status: 'loaded',
      file: { ...mesh, metadata: { execution_job_id: 'other' } },
    },
  })
  expect(invalid.meshes.has('von_mises.obj')).toBe(false)
})

function setup(cloudProject?: string) {
  const checkForUpdates = vi.fn(async () => ({
    changed: true,
    refreshed: true,
  }))
  const readDirectory = vi.fn(async (_path: string): Promise<string[]> => [])
  const createFile = vi.fn(async () => {})
  const operations = {
    stat: async (path: string) => ({
      kind: /\.(md|png|obj|vtu|json)$/.test(path) ? 'file' : 'directory',
    }),
    exists: async () => true,
    readDirectory,
    createFile,
  } as unknown as FileOperationsRegistryService
  const readFile = vi.fn(async (path: string) =>
    path.endsWith('.png')
      ? Uint8Array.from(png)
      : new TextEncoder().encode(
          '# Tip load\n\n![Stress (MPa)](stress.png)\n\n![remote](https://bad.example/unsafe.png)'
        )
  )
  const projects = createProjectSessionService({ readFile, writeFile: vi.fn() })
  const opening = projects.openProject({
    storage: cloudProject
      ? { type: 'cloud', projectId: cloudProject }
      : undefined,
    contents: { name: 'Bracket', path: '/Bracket', children: [] },
    metadata: { title: 'Bracket', readWriteAccess: true },
  })
  const exchanges: Exchange[] = conversation(plot)
  const snapshot = {
    context: {
      conversation: { exchanges },
      attachmentFetches: {},
    },
  }
  const controller = {
    sendOrQueue: vi.fn(),
    actor: {
      getSnapshot: () => snapshot,
      subscribe: () => ({ unsubscribe: vi.fn() }),
    },
  }
  const chat = {
    opening,
    controller: signal(controller),
  } as unknown as ContextType<typeof ProjectZookeeperContext>
  const lifetime = new AbortController()
  const historyFor = createRunHistory(lifetime.signal)
  const area = (
    <AnalysisArea
      history={historyFor(opening)}
      opening={opening}
      operations={operations}
      cloud={{ checkForUpdates }}
      projects={projects}
    />
  )
  const pane = (
    <ProjectZookeeperContext.Provider value={chat}>
      {area}
    </ProjectZookeeperContext.Provider>
  )
  const mounted = render(pane)
  return {
    opening,
    chat,
    operations,
    lifetime,
    projects,
    area,
    mounted,
    exchanges,
    createFile,
    readFile,
    readDirectory,
    checkForUpdates,
    controller,
  }
}

it('keeps the active 3D field and colored wireframe when switching between result views', async () => {
  const draw = vi.spyOn(WebGLRenderer.prototype, 'render')
  const { projects, opening, exchanges } = setup()
  const data = [
    ...new TextEncoder().encode(
      'v 0 0 0 1 0 0\nv 1 0 0 0 1 0\nv 0 1 0 0 0 1\nf 1 2 3'
    ),
  ]
  exchanges.push(
    ...conversation(
      ...['von_mises.obj', 'displacement.obj'].map((name) => ({
        ...plot,
        name,
        mimetype: 'model/obj',
        data,
      }))
    )
  )
  act(() => {
    projects.applyFileMutation(opening, {
      type: 'created',
      path: folder + 'report.md',
    })
  })
  const mesh = await screen.findByRole('button', { name: 'Mesh' })
  expect(screen.getByText(/3D results are in chat only/)).toBeVisible()
  const faces = screen.getByRole('button', { name: 'Faces' })
  const expectMode = (wireframe: boolean) => {
    const meshes: Mesh[] = []
    draw.mock.lastCall?.[0].traverseVisible((object) => {
      if (object instanceof Mesh) meshes.push(object)
    })
    expect(meshes).toMatchObject([
      { material: { wireframe, vertexColors: true } },
    ])
    expect(mesh).toHaveAttribute('aria-pressed', String(wireframe))
    expect(faces).toHaveAttribute('aria-pressed', String(!wireframe))
  }
  await waitFor(() => expectMode(false))
  fireEvent.click(mesh)
  expectMode(true)
  fireEvent.click(screen.getByRole('button', { name: 'Displacement' }))
  expectMode(true)
  const views = within(screen.getByRole('group', { name: 'Analysis view' }))
  const model = views.getByRole('button', { name: '3D' })
  const plots = views.getByRole('button', { name: 'Solver plots' })
  const report = views.getByRole('button', { name: 'Full report' })
  expect(model).toHaveAttribute('aria-pressed', 'true')
  expect(screen.queryByRole('figure')).toBeNull()
  fireEvent.click(plots)
  expect(plots).toHaveAttribute('aria-pressed', 'true')
  expect(mesh).not.toBeVisible()
  expect(
    await screen.findByRole('button', { name: 'Enlarge Stress (MPa)' })
  ).toBeVisible()
  fireEvent.click(report)
  expect(report).toHaveAttribute('aria-pressed', 'true')
  expect(screen.queryByRole('figure')).toBeNull()
  expect(
    screen.getByRole('heading', { name: 'Tip load', level: 1 })
  ).toBeVisible()
  expect(screen.getByRole('button', { name: 'Export full PDF' })).toBeVisible()
  fireEvent.click(model)
  expect(mesh).toBeVisible()
  expect(screen.getByRole('button', { name: 'Displacement' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  expectMode(true)
  fireEvent.click(faces)
  expectMode(false)
  fireEvent.click(screen.getByRole('button', { name: 'Expand' }))
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(screen.getByRole('button', { name: 'Expand' })).toBeVisible()
})

it('carries mesh preferences across runs without forcing a missing field', async () => {
  const { projects, opening, exchanges } = setup()
  const other = '380d87dd-a069-40da-a926-ace3fe50b585'
  const data = [
    ...new TextEncoder().encode(
      'v 0 0 0 1 0 0\nv 1 0 0 0 1 0\nv 0 1 0 0 0 1\nf 1 2 3'
    ),
  ]
  for (const id of [job, other]) {
    const names =
      id === job ? ['von_mises.obj', 'displacement.obj'] : ['von_mises.obj']
    exchanges.push(
      ...conversation(
        ...names.map((name) => ({
          name,
          data,
          mimetype: 'model/obj',
          metadata: { execution_job_id: id },
        }))
      )
    )
  }
  act(() => {
    for (const [i, id] of [job, other, job].entries()) {
      projects.applyFileMutation(opening, {
        type: 'created',
        path:
          '/Bracket/analysis/run-170000000000' +
          i +
          '-' +
          id +
          '/' +
          id +
          '/report.md',
      })
    }
  })
  const button = (name: string | RegExp) => screen.getByRole('button', { name })
  fireEvent.click(await screen.findByRole('button', { name: 'Mesh' }))
  fireEvent.click(button('Displacement'))
  for (const run of [1, 2, 3]) {
    fireEvent.click(button(new RegExp('^Run ' + run + ' ·')))
    expect(await screen.findByRole('button', { name: 'Mesh' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    if (run === 2) {
      expect(button('Displacement')).toBeDisabled()
      expect(button('Stress')).toHaveAttribute('aria-pressed', 'true')
    } else {
      expect(button('Displacement')).toHaveAttribute('aria-pressed', 'true')
    }
  }
})

it('finds only the overall stress in a results table, including after the headline rows', () => {
  const report = [
    '# Clevis',
    '## Results',
    '| Quantity | Result |',
    '| --- | --- |',
    '| Peak total displacement | 0.007 mm |',
    '| Peak von Mises stress on pivot bore | 69.3 MPa |',
  ].join('\n')
  expect(reportSummary(report).peakStress).toBeUndefined()
  expect(
    reportSummary(report + '\n| Peak von Mises stress | missing |').peakStress
  ).toBeUndefined()
  const summary = reportSummary(
    report + '\n| Peak von Mises stress | **106.7 MPa** |'
  )
  expect(summary.peakStress).toBe('106.7 MPa')
  expect(summary.metrics).toHaveLength(2)
})

const run = 'run-1797616184172-12345678-1234-4123-8123-123456789abc'
const result = '/Bracket/analysis/' + run + '/' + job + '/'
const refreshButton = () =>
  screen.getByRole('button', { name: 'Refresh analysis runs' })
const add = (fixture: ReturnType<typeof setup>, paths: string[]) =>
  act(() => {
    for (const path of paths) {
      fixture.projects.applyFileMutation(fixture.opening, {
        type: 'created',
        path,
      })
    }
  })

it('points to Zookeeper without a prompt or hidden submission in either empty state', async () => {
  const fixture = setup()
  await screen.findByText('No saved simulations yet')
  expect(screen.getByText(/Run simulations in Zookeeper/)).toBeVisible()
  expect(
    screen.getByText(/New simulations require Pro or higher/)
  ).toBeVisible()
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(screen.getAllByRole('button')).toEqual([refreshButton()])
  expect(fixture.controller.sendOrQueue).not.toHaveBeenCalled()
  expect(fixture.createFile).not.toHaveBeenCalled()
  expect(subscription).not.toHaveBeenCalled()
  fixture.mounted.unmount()
  render(<EmptyAnalysis />)
  expect(screen.getByText(/Open a project/)).toBeVisible()
  expect(screen.queryByRole('button')).toBeNull()
  expect(screen.queryByRole('textbox')).toBeNull()
})

it('discovers new and changed reports without chat, retaining the selected historical run', async () => {
  const q = setup()
  q.mounted.unmount()
  render(q.area)
  await screen.findByText('No saved simulations yet')
  let title = 'First'
  q.readFile.mockImplementation(async (path) =>
    new TextEncoder().encode(
      path === folder + 'report.md' ? '# ' + title : '# Second'
    )
  )
  add(q, [folder + 'report.md'])
  await screen.findByRole('heading', { name: 'First' })
  add(q, [result + 'report.md'])
  await screen.findByRole('heading', { name: 'Second' })
  fireEvent.click(screen.getByRole('button', { name: /^Run 1/ }))
  await screen.findByRole('heading', { name: 'First' })
  title = 'Changed by project'
  act(() => {
    const current = q.opening.project.peek()
    q.projects.updateProject(q.opening, {
      ...current,
      contents: { ...current.contents },
    })
  })
  await screen.findByRole('heading', { name: title })
  title = 'Changed on disk'
  fireEvent.click(refreshButton())
  await screen.findByRole('heading', { name: title })
  expect(screen.getByRole('button', { name: /^Run 1/ })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  expect(screen.getByRole('button', { name: /^Run 2/ })).toHaveAttribute(
    'aria-pressed',
    'false'
  )
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(
    screen.queryByRole('button', { name: /New run|Ask Zookeeper/ })
  ).toBeNull()
  expect(q.createFile).not.toHaveBeenCalled()
})

it('reads saved heatmaps, both local surfaces and solver ranges with no editor or chat', async () => {
  const q = setup()
  q.mounted.unmount()
  const original = q.opening.project.peek()
  q.projects.updateProject(q.opening, {
    ...original,
    metadata: { ...original.metadata, readWriteAccess: false },
  })
  q.readDirectory.mockImplementation(async (path) => {
    if (path === '/Bracket/analysis') return [run]
    if (path.endsWith(run)) return [job]
    return [
      'report.md',
      'stress.png',
      'disp.png',
      'von_mises.obj',
      'displacement.obj',
      'summary.json',
    ]
  })
  const mesh = 'v 0 0 0 1 0 0\nv 1 0 0 0 1 0\nv 0 1 0 0 0 1\nf 1 2 3'
  q.readFile.mockImplementation(async (path) => {
    if (path.endsWith('.png')) return Uint8Array.from(png)
    const text = path.endsWith('.obj')
      ? mesh
      : path.endsWith('.json')
        ? JSON.stringify({
            job_id: job,
            report: { von_mises: { min: 0, max: 77.2, units: 'MPa' } },
          })
        : '# Link: 200 N pull\n\n![Stress](stress.png)\n![Displacement](disp.png)'
    return new TextEncoder().encode(text)
  })
  render(q.area)
  expect(await screen.findByRole('button', { name: 'Mesh' })).toBeVisible()
  expect(await screen.findByText('77.2')).toBeVisible()
  expect(q.readFile).toHaveBeenCalledWith(result + 'von_mises.obj')
  fireEvent.click(screen.getByRole('button', { name: 'Displacement' }))
  await waitFor(() =>
    expect(q.readFile).toHaveBeenCalledWith(result + 'displacement.obj')
  )
  fireEvent.click(screen.getByRole('button', { name: 'Solver plots' }))
  await screen.findByRole('button', { name: 'Enlarge Stress' })
  await screen.findByRole('button', { name: 'Enlarge Displacement' })
  expect(screen.queryByText(/chat only/)).toBeNull()
  expect(q.createFile).not.toHaveBeenCalled()
  expect(q.projects.listFiles()).toHaveLength(6)
  const pdfSpy = vi
    .spyOn(pdf, 'analysisPdf')
    .mockResolvedValue({ name: 'fixture.pdf', contents: new Uint8Array() })
  vi.spyOn(browser, 'saveWithDownloadLink').mockImplementation(() => {})
  fireEvent.click(screen.getByRole('button', { name: 'Export PDF' }))
  await waitFor(() => expect(pdfSpy).toHaveBeenCalledOnce())
  expect(pdfSpy.mock.calls[0][0]).toMatchObject({
    id: job,
    run,
    plots: [{ caption: 'Stress' }, { caption: 'Displacement' }],
  })
})

const flowSummary = JSON.stringify({
  job_id: job,
  report: {
    pressure: { min: -12.3, max: 425, units: 'Pa' },
    velocity: { min: 0, max: 5.67, units: 'm/s' },
  },
})
const surface = 'v 0 0 0 1 0 0\nv 1 0 0 0 1 0\nv 0 1 0 0 0 1\nf 1 2 3'

it('opens both saved flow surfaces without treating velocity as displacement and restores each run’s field', async () => {
  const q = setup()
  q.mounted.unmount()
  const worker = vi.fn()
  vi.stubGlobal('Worker', worker)
  const flowAssets = [
    'pressure.obj',
    'velocity.obj',
    'fields.vtu',
    'summary.json',
    'pressure.png',
    'velocity.png',
    'report.md',
  ]
  q.readDirectory.mockImplementation(async (path) => {
    if (path === '/Bracket/analysis') return [job, run]
    if (path.endsWith(run)) return [job]
    return path.startsWith(result) || path === result.slice(0, -1)
      ? flowAssets
      : ['von_mises.obj', 'displacement.obj', 'report.md']
  })
  q.readFile.mockImplementation(async (path) => {
    if (path.endsWith('.png')) return Uint8Array.from(png)
    const value = path.endsWith('.obj')
      ? surface
      : path.endsWith('.json')
        ? flowSummary
        : path.startsWith(result)
          ? '# Duct\n\n![Pressure plot](pressure.png)\n![Velocity plot](velocity.png)'
          : '# Bracket'
    return new TextEncoder().encode(value)
  })
  render(q.area)
  const button = (name: string | RegExp) => screen.getByRole('button', { name })
  await screen.findByText('Pressure (Pa)')
  expect(button('Pressure')).toHaveAttribute('aria-pressed', 'true')
  expect(await screen.findByText('-12.3')).toBeVisible()
  expect(screen.getByText('425')).toBeVisible()
  expect(q.readFile).toHaveBeenCalledWith(result + 'pressure.obj')
  fireEvent.click(button('Velocity'))
  expect(await screen.findByText('Velocity (m/s)')).toBeVisible()
  expect(screen.getByText('5.67')).toBeVisible()
  await waitFor(() =>
    expect(q.readFile).toHaveBeenCalledWith(result + 'velocity.obj')
  )
  fireEvent.click(button('Expand'))
  const modal = within(screen.getByRole('dialog'))
  expect(modal.getByRole('button', { name: 'Velocity' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  expect(
    modal.queryByRole('button', { name: /Stress|Displacement/ })
  ).toBeNull()
  expect(modal.queryByRole('checkbox', { name: 'Section' })).toBeNull()
  expect(modal.queryByRole('slider', { name: 'Deformation scale' })).toBeNull()
  expect(modal.queryByText(/Click to probe/)).toBeNull()
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  fireEvent.click(button('Solver plots'))
  expect(
    await screen.findByRole('button', { name: 'Enlarge Pressure plot' })
  ).toBeVisible()
  expect(button('Enlarge Velocity plot')).toBeVisible()
  fireEvent.click(button('3D'))
  fireEvent.click(button(/^Run 1/))
  await screen.findByRole('button', { name: 'Stress' })
  expect(screen.queryByRole('button', { name: 'Velocity' })).toBeNull()
  fireEvent.click(button('Displacement'))
  fireEvent.click(button(/^Run 2/))
  expect(
    await screen.findByRole('button', { name: 'Velocity' })
  ).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(button(/^Run 1/))
  expect(
    await screen.findByRole('button', { name: 'Displacement' })
  ).toHaveAttribute('aria-pressed', 'true')
  expect(q.readFile).not.toHaveBeenCalledWith(result + 'fields.vtu')
  expect(worker).not.toHaveBeenCalled()
  expect(q.createFile).not.toHaveBeenCalled()
})

it.each(['missing', 'invalid'])(
  'falls back to plots with %s flow surfaces and a flow VTU',
  async (kind) => {
    const q = setup()
    q.mounted.unmount()
    q.readFile.mockImplementation(async (path) => {
      if (path.endsWith('.png')) return Uint8Array.from(png)
      return new TextEncoder().encode(
        path.endsWith('.json')
          ? flowSummary
          : '# Duct\n\n![Speed](velocity.png)'
      )
    })
    add(
      q,
      [
        'report.md',
        'fields.vtu',
        'summary.json',
        'velocity.png',
        ...(kind === 'invalid' ? ['pressure.obj'] : []),
      ].map((name) => result + name)
    )
    render(q.area)
    expect(
      await screen.findByRole('button', { name: 'Enlarge Speed' })
    ).toBeVisible()
    expect(
      screen.queryByRole('button', { name: /^3D$|Stress|Displacement/ })
    ).toBeNull()
    expect(q.readFile).not.toHaveBeenCalledWith(result + 'fields.vtu')
  }
)

it('does not use a flow VTU to enable a missing pressure surface', async () => {
  const q = setup()
  q.mounted.unmount()
  q.readFile.mockImplementation(async (path) =>
    new TextEncoder().encode(path.endsWith('.obj') ? surface : '# Duct')
  )
  add(
    q,
    ['report.md', 'fields.vtu', 'velocity.obj'].map((name) => result + name)
  )
  render(q.area)
  expect(
    await screen.findByRole('button', { name: 'Velocity' })
  ).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('button', { name: 'Pressure' })).toBeDisabled()
  expect(screen.getByText('Low')).toBeVisible()
  expect(q.readFile).not.toHaveBeenCalledWith(result + 'fields.vtu')
})

it('reloads a known report when a newer cloud revision arrives during opening', async () => {
  const q = setup('cloud-id')
  await screen.findByText('No saved simulations yet')
  q.mounted.unmount()
  const pending = Promise.withResolvers<{
    changed: boolean
    refreshed: boolean
  }>()
  q.checkForUpdates.mockReturnValueOnce(pending.promise)
  q.readFile.mockResolvedValue(new TextEncoder().encode('# Cached'))
  add(q, [result + 'report.md'])
  render(q.area)
  await screen.findByRole('heading', { name: 'Cached' })
  q.readFile.mockResolvedValue(new TextEncoder().encode('# Updated'))
  await act(async () => pending.resolve({ changed: true, refreshed: true }))
  await screen.findByRole('heading', { name: 'Updated' })
  expect(q.createFile).not.toHaveBeenCalled()
})

it('keeps the report available when stored solver fields cannot start the worker', async () => {
  const q = setup()
  q.mounted.unmount()
  vi.stubGlobal(
    'Worker',
    class {
      constructor() {
        throw new Error('Worker unavailable')
      }
    }
  )
  q.readFile.mockResolvedValue(new TextEncoder().encode('# Report'))
  add(q, [result + 'report.md', result + 'fields.vtu'])
  render(q.area)
  expect(await screen.findByText(/Could not load solver fields/)).toBeVisible()
  expect(q.readFile).toHaveBeenCalledWith(result + 'fields.vtu')
  fireEvent.click(screen.getByRole('button', { name: 'Full report' }))
  expect(await screen.findByRole('heading', { name: 'Report' })).toBeVisible()
  expect(q.createFile).not.toHaveBeenCalled()
})

it('uses only each run’s own saved plots when the solver ID is reused', async () => {
  const q = setup()
  const secondRun = 'run-1797616184173-12345678-1234-4123-8123-123456789abd'
  const second = result.replace(run, secondRun)
  q.exchanges.push(...conversation({ ...plot, name: 'extra.png' }))
  q.readFile.mockImplementation(async (path) => {
    if (path.endsWith('.png')) {
      return Uint8Array.from([...png, path.startsWith(second) ? 2 : 1])
    }
    return new TextEncoder().encode('# Link\n\n![Stress](stress.png)')
  })
  add(q, [
    result + 'report.md',
    result + 'stress.png',
    second + 'report.md',
    second + 'stress.png',
  ])
  const generate = vi
    .spyOn(pdf, 'analysisPdf')
    .mockResolvedValue({ name: 'fixture.pdf', contents: new Uint8Array() })
  vi.spyOn(browser, 'saveWithDownloadLink').mockImplementation(() => {})
  for (const number of [2, 1]) {
    fireEvent.click(
      await screen.findByRole('button', { name: new RegExp('^Run ' + number) })
    )
    await screen.findByRole('button', { name: 'Enlarge Stress' })
    expect(screen.queryByText(/chat only/)).toBeNull()
    expect(
      screen.queryByRole('button', { name: 'Save plots to project' })
    ).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Export PDF' }))
    await waitFor(() => expect(generate).toHaveBeenCalledTimes(3 - number))
    const { plots, run: source } = generate.mock.calls[2 - number][0]
    expect(source).toBe(number === 2 ? secondRun : run)
    expect(plots).toHaveLength(1)
    expect([...new Uint8Array(await plots[0].blob.arrayBuffer())]).toEqual([
      ...png,
      number,
    ])
  }
  expect(q.createFile).not.toHaveBeenCalled()
})

it('refreshes empty cloud projects, handles a failed lookup and discovers later files', async () => {
  const q = setup('cloud-id')
  await screen.findByText('No saved simulations yet')
  expect(q.checkForUpdates).toHaveBeenCalledWith(
    'cloud-id',
    expect.any(Function)
  )
  q.checkForUpdates.mockRejectedValueOnce(new Error('Offline'))
  fireEvent.click(refreshButton())
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Could not refresh'
  )
  q.readDirectory.mockImplementation(async (path) =>
    path.endsWith('analysis') ? [job] : ['report.md']
  )
  fireEvent.click(refreshButton())
  await screen.findByRole('heading', { name: 'Tip load' })
  expect(screen.queryByRole('alert')).toBeNull()
  expect(q.createFile).not.toHaveBeenCalled()
})

it.each(['switch project', 'remove plugin'])(
  'ignores a stale refresh on %s',
  async (change) => {
    const q = setup('cloud-id')
    await screen.findByText('No saved simulations yet')
    q.readDirectory.mockClear()
    await act(async () => {
      fireEvent.click(refreshButton())
      if (change === 'switch project') {
        q.projects.openProject({
          contents: { name: 'Other', path: '/Other', children: [] },
          metadata: { title: 'Other', readWriteAccess: true },
        })
      } else {
        q.lifetime.abort()
      }
    })
    expect(q.readDirectory).not.toHaveBeenCalled()
    expect(q.projects.listFiles()).toHaveLength(0)
  }
)

function account(id: string) {
  return {
    isLoggedIn: signal(true),
    token: signal('fixture'),
    user: signal({
      id,
      image: '',
      username: 'fixture',
      created_at: '',
      updated_at: '',
    }),
    organization: {
      current: signal<UserOrgInfo>(),
      loading: signal(false),
      error: signal<Error>(),
      refresh: vi.fn(),
    },
  }
}
it.each(['free', 'plus'])(
  'offers an upgrade on %s while leaving saved reports readable',
  async (tier) => {
    const q = setup()
    q.mounted.unmount()
    const auth = account('a')
    subscription.mockResolvedValue({ modeling_app: { name: tier } })
    add(q, [folder + 'report.md'])
    render(<AnalysisArea {...q.area.props} auth={auth} />)
    await screen.findByRole('heading', { name: 'Tip load' })
    const link = await screen.findByRole('link', { name: 'Upgrade to Pro' })
    expect(link).toHaveAttribute(
      'href',
      withSiteBaseURL('/account?updatePlan=true')
    )
    expect(screen.getByRole('button', { name: 'Export PDF' })).toBeVisible()
    expect(q.createFile).not.toHaveBeenCalled()
  }
)
it('hides stale plans when switching user, refreshing after upgrade or losing the lookup', async () => {
  const auth = account('a')
  const stale = Promise.withResolvers<{ modeling_app: { name: string } }>()
  subscription
    .mockReturnValueOnce(stale.promise)
    .mockResolvedValueOnce({ modeling_app: { name: 'team' } })
  render(<EmptyAnalysis auth={auth} />)
  act(() => {
    auth.user.value = { ...auth.user.peek(), id: 'b' }
  })
  await act(async () => stale.resolve({ modeling_app: { name: 'free' } }))
  expect(screen.queryByRole('link')).toBeNull()
  for (const name of [
    'free',
    'pro',
    'plus',
    'enterprise',
    'enterprise-free',
    'unknown',
    undefined,
  ]) {
    subscription.mockResolvedValueOnce({ modeling_app: { name } })
    await act(async () => {
      fireEvent.focus(window)
    })
    expect(!!screen.queryByRole('link')).toBe(
      name === 'free' || name === 'plus'
    )
  }
  subscription.mockResolvedValueOnce({ modeling_app: { name: 'free' } })
  act(() => {
    auth.token.value = 'renewed-fixture'
  })
  await screen.findByRole('link', { name: 'Upgrade to Pro' })
  subscription.mockRejectedValueOnce(new Error('Unavailable'))
  await act(async () => {
    fireEvent.focus(window)
  })
  expect(screen.queryByRole('link')).toBeNull()
  expect(screen.getByText(/require Pro or higher/)).toBeVisible()
  expect(subscription).toHaveBeenCalledTimes(11)
})

it('directs lower-tier organization members to their admin', async () => {
  const auth = account('a')
  auth.organization.current.value = {
    id: 'org',
    role: 'member',
    created_at: '',
    updated_at: '',
  }
  subscription.mockResolvedValue({ modeling_app: { name: 'plus' } })
  render(<EmptyAnalysis auth={auth} />)
  await screen.findByText(/Ask your organization admin/)
  expect(screen.queryByRole('link')).toBeNull()
})

it('offers the account upgrade to an organization admin and clears it on sign-out', async () => {
  const auth = account('admin')
  auth.organization.current.value = {
    id: 'org',
    role: 'admin',
    created_at: '',
    updated_at: '',
  }
  subscription.mockResolvedValue({ modeling_app: { name: 'free' } })
  render(<EmptyAnalysis auth={auth} />)
  await screen.findByRole('link', { name: 'Upgrade to Pro' })
  act(() => {
    auth.isLoggedIn.value = false
  })
  expect(screen.queryByRole('link')).toBeNull()
  fireEvent.focus(window)
  expect(subscription).toHaveBeenCalledOnce()
})

it('shows how to load a missing plot instead of exporting an incomplete report', async () => {
  const { projects, opening, exchanges } = setup()
  exchanges.length = 0
  const generate = vi.spyOn(pdf, 'analysisPdf')
  act(() => {
    projects.applyFileMutation(opening, {
      type: 'created',
      path: folder + 'report.md',
    })
  })
  fireEvent.click(await screen.findByRole('button', { name: 'Full report' }))
  fireEvent.click(screen.getByRole('button', { name: 'Export full PDF' }))
  expect(generate).not.toHaveBeenCalled()
  expect(screen.getByRole('button', { name: 'Solver plots' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  expect(screen.getByText(/stress.png is missing/)).toBeVisible()
})

it('retries a blank report after the file is filled', async () => {
  const q = setup()
  q.readFile.mockResolvedValue(new TextEncoder().encode(' \n '))
  add(q, [folder + 'report.md'])
  expect(await screen.findByRole('alert')).toHaveTextContent('report is empty')
  q.readFile.mockResolvedValue(new TextEncoder().encode('# Ready'))
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  expect(await screen.findByRole('heading', { name: 'Ready' })).toBeVisible()
  expect(q.createFile).not.toHaveBeenCalled()
})

it('closes enlarged plots with Escape before the app can consume the key', async () => {
  const { projects, opening } = setup()
  act(() => {
    projects.applyFileMutation(opening, {
      type: 'created',
      path: folder + 'report.md',
    })
  })
  fireEvent.click(await screen.findByRole('button', { name: /Enlarge/ }))
  const dialog = screen.getByRole('dialog')
  const globalEscape = vi.fn((event: KeyboardEvent) => event.preventDefault())
  document.addEventListener('keydown', globalEscape)
  try {
    fireEvent.keyDown(within(dialog).getByRole('button', { name: 'Close' }), {
      key: 'Escape',
    })
    expect(globalEscape).not.toHaveBeenCalled()
    expect(dialog).not.toHaveAttribute('open')
  } finally {
    document.removeEventListener('keydown', globalEscape)
  }
})

it('leaves old plots in chat until requested and recovers from missing report files', async () => {
  const { projects, opening, createFile, readFile } = setup()
  readFile.mockRejectedValueOnce(new Error('File not ready'))
  act(() => {
    projects.applyFileMutation(opening, {
      type: 'created',
      path: folder + 'report.md',
    })
  })
  await screen.findByText(/Could not read the analysis report/)
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  const save = await screen.findByRole('button', {
    name: 'Save plots to project',
  })
  expect(createFile).not.toHaveBeenCalled()
  createFile.mockRejectedValueOnce(new Error('Plot already exists'))
  fireEvent.click(save)
  await screen.findByText('Plot already exists')
  expect(createFile).toHaveBeenCalledTimes(1)
  expect(projects.listFiles().map((entry) => entry.name)).toEqual(['report.md'])
})

it('shows only the headline results, warnings and plots ahead of the full legacy report', async () => {
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = () => 'blob:stress'
      static revokeObjectURL = vi.fn()
    }
  )
  const { projects, opening, readFile, createFile } = setup()
  const report = [
    '# Clevis link: 4.905 kN static pull',
    '**Model revision:** 0123456789abcdef',
    '## Inputs',
    '| Quantity | Value |',
    '| --- | --- |',
    '| Load | 4.905 kN |',
    '',
    '## Results',
    'Static pull',
    '',
    '| Quantity | Result | Location / check |',
    '| --- | --- | --- |',
    '| Peak von Mises stress | **106.7 MPa** | Bore |',
    '| Maximum total displacement | 0.00701 mm | Rim |',
    '| Support reaction | −4,905 N | Support |',
    '',
    '![Stress (MPa), undeformed geometry](stress.png)',
    '![Stress (MPa), undeformed geometry](stress.png)',
    '',
    '## Interpretation and limits',
    'Capacity is undetermined. Do not approve a lift. Additional modeling is required.',
  ].join('\n')
  readFile.mockResolvedValue(new TextEncoder().encode(report))
  act(() => {
    projects.applyFileMutation(opening, {
      type: 'created',
      path: folder + 'report.md',
    })
  })
  expect(
    await screen.findByRole('heading', { name: 'Clevis link' })
  ).toBeVisible()
  expect(
    within(screen.getByRole('article', { name: 'Analysis results' })).getByText(
      '4.905 kN static pull'
    )
  ).toBeVisible()
  const results = screen.getAllByRole('definition')[0]
  expect(results).toHaveTextContent('106.7 MPa')
  expect(screen.getAllByRole('definition')[1]).toHaveTextContent('0.00701 mm')
  expect(
    screen.getByText('Capacity is undetermined. Do not approve a lift.')
  ).toBeVisible()
  expect(
    await screen.findByRole('button', {
      name: 'Enlarge Stress (MPa), undeformed geometry',
    })
  ).toBeVisible()
  expect(screen.getByText('Stress (MPa)')).toBeVisible()
  const generate = vi.spyOn(pdf, 'analysisPdf').mockResolvedValue({
    name: 'Clevis link.pdf',
    contents: new Uint8Array([37, 80, 68, 70]),
  })
  const download = vi
    .spyOn(browser, 'saveWithDownloadLink')
    .mockImplementation(() => {})
  fireEvent.click(screen.getByRole('button', { name: 'Export PDF' }))
  await waitFor(() => expect(download).toHaveBeenCalledTimes(1))
  expect(generate.mock.calls[0][0]).toMatchObject({
    id: job,
    details: undefined,
    plots: [
      { caption: 'Stress (MPa), undeformed geometry', blob: expect.any(Blob) },
    ],
  })
  expect(download.mock.calls[0][0].type).toBe('application/pdf')
  expect(download.mock.calls[0][1]).toBe('Clevis link.pdf')
  expect(download.mock.calls[0][3]).toMatchObject({
    message: expect.stringContaining('downloads for “Clevis link.pdf”'),
    duration: 6000,
  })
  const details = screen.getByRole('button', { name: 'Full report' })
  expect(screen.queryByRole('button', { name: '3D' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Solver plots' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  expect(screen.queryByText(/0123456789abcdef/)).toBeNull()
  fireEvent.click(details)
  expect(await screen.findByText('−4,905 N')).toBeVisible()
  expect(screen.getByText(/0123456789abcdef/)).toBeVisible()
  expect(screen.queryByRole('figure')).toBeNull()
  expect(screen.queryByRole('definition')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Export full PDF' }))
  await waitFor(() => expect(download).toHaveBeenCalledTimes(2))
  expect(generate.mock.calls[1][0].details).toBe(report)
  expect(generate.mock.calls[1][0].plots).toEqual(
    generate.mock.calls[0][0].plots
  )
  fireEvent.click(screen.getByRole('button', { name: 'Solver plots' }))
  expect(screen.queryByText(/0123456789abcdef/)).toBeNull()
  expect(createFile).not.toHaveBeenCalled()
  expect(screen.queryByRole('textbox')).toBeNull()
})

it('keeps the answer and limits visible without treating inputs or a failed solve as results', () => {
  const summary = reportSummary(
    [
      '# Plate: reverse load',
      '## Inputs',
      '| Quantity | Value |',
      '| --- | --- |',
      '| Force | 25 N |',
      '',
      '## Takeaway',
      'The solver failed to converge.',
      '## Limits',
      '- No displacement can be reported.',
      '- Do not use this run.',
      '',
      '## Details',
      'Mesh diagnostics',
    ].join('\n')
  )
  expect(summary).toEqual({
    title: 'Plate',
    subtitle: 'reverse load',
    metrics: [],
    takeaway: 'The solver failed to converge.',
    limit: 'No displacement can be reported. Do not use this run.',
  })
})

it('keeps plain reports readable when there are no plots or structured results', async () => {
  const { projects, opening, readFile, exchanges } = setup()
  exchanges.length = 0
  readFile.mockResolvedValue(
    new TextEncoder().encode('# Load case\n\nMesh generation failed.')
  )
  act(() => {
    projects.applyFileMutation(opening, {
      type: 'created',
      path: folder + 'report.md',
    })
  })
  expect(await screen.findByText('Mesh generation failed.')).toBeVisible()
  expect(screen.queryByRole('group', { name: 'Analysis view' })).toBeNull()
})
