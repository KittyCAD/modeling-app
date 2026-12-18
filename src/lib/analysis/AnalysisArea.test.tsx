import '@src/lib/projectSession/next/testFeature'
import type { Exchange } from '@src/lib/zookeeper/zookeeperManagerMachine'
import type { MlCopilotFile } from '@kittycad/lib'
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
import { provide, Registry, slot } from 'plankton'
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
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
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
import {
  fileOperationsService,
  type FileOperationsRegistryService,
} from '@src/registry/contracts/fileOperations'
import { projectSessionService } from '@src/lib/projectSession/next/contract'

vi.mock('@src/lib/boot', () => ({}))
vi.mock('@src/lib/wasm_lib_wrapper', () => ({}))
vi.mock('@src/lib/fs-zds', async () => ({
  default: (await import('node:path')).posix,
}))

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('installs a project area and opens it once beside Zookeeper, retaining the Design panes', async () => {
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
  expect(showAnalysis(stack)).toMatchObject({
    direction: 'horizontal',
    children: [
      {
        children: [
          { areaId: 'analysis', collapsed: false },
          { areaId: 'factory.make', collapsed: true },
        ],
      },
      { areaId: 'ttc' },
    ],
  })
  expect(showAnalysis(make)).toMatchObject({
    direction: 'horizontal',
    children: [
      { direction: 'vertical', children: [{ areaId: 'analysis' }, make] },
      { areaId: 'ttc' },
    ],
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
      kind:
        path.endsWith('.md') || path.endsWith('.png') ? 'file' : 'directory',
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
  const active = {
    editor: { opening, src: signal('/Bracket/body/main.kcl') },
  } as unknown as EditorAreaGroup
  const sendOrQueue = vi.fn()
  const exchanges: Exchange[] = conversation(plot)
  const snapshot = {
    context: {
      conversation: { exchanges },
      attachmentFetches: {},
    },
  }
  const controller = {
    sendOrQueue,
    actor: {
      getSnapshot: () => snapshot,
      subscribe: () => ({ unsubscribe: vi.fn() }),
    },
    queue: signal([]),
    isClearingChat: signal(false),
    showManualConnect: signal(false),
    conversationDetails: signal(new Map()),
    currentConversationId: signal('example'),
  }
  const chat = {
    opening,
    controller: signal(controller),
    editor: signal(active.editor),
    settings: signal({
      current: signal({ app: { zookeeperMode: { user: 'mode' } } }),
    }),
  } as unknown as ContextType<typeof ProjectZookeeperContext>
  const lifetime = new AbortController()
  const historyFor = createRunHistory(lifetime.signal)
  const area = (
    <AnalysisArea
      history={historyFor(opening)}
      opening={opening}
      active={active}
      operations={operations}
      cloud={{ checkForUpdates }}
      projects={projects}
      Files={() => null}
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
    active,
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
    sendOrQueue,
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

it('shows elapsed request time while browsing without sending a second request', () => {
  vi.useFakeTimers()
  const { sendOrQueue } = setup()
  fireEvent.click(screen.getByRole('button', { name: 'Ask Zookeeper' }))
  const runs = within(screen.getByRole('region', { name: 'Analysis runs' }))
  expect(runs.getByText('Requested just now')).toBeVisible()
  fireEvent.click(runs.getByRole('button', { name: 'New run' }))
  expect(screen.getByRole('textbox')).toBeVisible()
  act(() => {
    vi.advanceTimersByTime(180000)
  })
  expect(runs.getByText('Requested 3 min ago')).toBeVisible()
  expect(sendOrQueue).toHaveBeenCalledTimes(1)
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

function requestFolder(prompt: string) {
  const match = prompt.match(
    /(analysis\/run-\d{13}-[a-f0-9-]{36}\/)<job_id>\/report\.md/
  )
  if (!match) throw new Error('Missing analysis output directory')
  return match[1]
}

it('keeps a pending run across remounts and saves the matching plot once across panes', async ({
  onTestFinished,
}) => {
  const {
    mounted,
    opening,
    projects,
    exchanges,
    sendOrQueue,
    createFile,
    chat,
    active,
    operations,
  } = setup()
  mounted.unmount()
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  const plugin = slot([analysis])
  await registry.configure([
    plugin,
    provide(fileOperationsService, operations),
    provide(projectSessionService, projects),
  ])
  const pane = () => {
    const area = registry
      .get(workspaceAreasFacet)
      .find((item) => item.id === 'analysis')
    if (area?.scope !== 'project') throw new Error('Analysis is missing')
    return (
      <ProjectZookeeperContext.Provider value={chat}>
        <area.Component opening={opening} active={active} Files={() => null} />
      </ProjectZookeeperContext.Provider>
    )
  }
  const first = render(pane())
  fireEvent.change(await screen.findByRole('textbox'), {
    target: { value: 'Pull 100 N' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Ask Zookeeper' }))
  const [prompt, , [brief]] = sendOrQueue.mock.calls[0]
  const target = '/Bracket/' + requestFolder(prompt) + job + '/'
  first.unmount()
  const reopened = render(pane())
  expect(
    screen.getByRole('button', { name: 'Requested · Pull 100 N' })
  ).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByText('Continue in Zookeeper')).toBeVisible()
  reopened.unmount()
  exchanges.unshift({
    request: {
      type: 'user',
      content: prompt,
      additional_files: [
        { name: brief.name, mimetype: 'text/plain', data: [] },
      ],
    },
    responses: [],
    deltasAggregated: '',
  })
  projects.applyFileMutation(opening, {
    type: 'created',
    path: target + 'report.md',
  })
  const both = render(
    <>
      {pane()}
      {pane()}
    </>
  )
  await waitFor(() =>
    expect(createFile).toHaveBeenCalledWith(
      target + 'stress.png',
      Uint8Array.from(png)
    )
  )
  expect(createFile).toHaveBeenCalledOnce()
  expect(sendOrQueue).toHaveBeenCalledOnce()
  expect(screen.queryByText('Requested just now')).toBeNull()
  both.unmount()
  await registry.replace(plugin, [])
  await registry.replace(plugin, [analysis])
  render(pane())
  expect(await screen.findByRole('heading', { name: 'Tip load' })).toBeVisible()
  expect(createFile).toHaveBeenCalledOnce()
})

it('keeps both reports when consecutive prompts reuse a solve, even after reopening', async () => {
  const { projects, opening, exchanges, sendOrQueue, readFile, mounted, area } =
    setup()
  exchanges.length = 0
  const ask = () => {
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'Repeat this case' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Ask Zookeeper' }))
    return (
      '/Bracket/' +
      requestFolder(sendOrQueue.mock.lastCall?.[0]) +
      job +
      '/report.md'
    )
  }
  const first = ask()
  readFile.mockImplementation(async (path: string) =>
    new TextEncoder().encode(
      path === first ? '# Original load' : '# Revised load'
    )
  )
  const add = (path: string) =>
    act(() => {
      projects.applyFileMutation(opening, { type: 'created', path })
    })
  add(first)
  const runs = () =>
    within(screen.getByRole('region', { name: 'Analysis runs' }))
  const firstRun = () =>
    runs().getByRole('button', { name: 'Run 1 · Original load' })
  await screen.findByRole('heading', { name: 'Original load' })
  fireEvent.click(screen.getByRole('button', { name: 'New run' }))
  const second = ask()
  expect(second).not.toBe(first)
  const waiting = runs().getByRole('button', {
    name: 'Requested · Repeat this case',
  })
  expect(waiting).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(firstRun())
  await screen.findByRole('heading', { name: 'Original load' })
  expect(waiting).toHaveAttribute('aria-pressed', 'false')
  fireEvent.click(waiting)
  expect(screen.getByText('Continue in Zookeeper')).toBeVisible()
  add(second)
  await screen.findByRole('heading', { name: 'Revised load' })
  expect(runs().queryByText(/^Requested/)).toBeNull()
  expect(projects.listFiles().map((entry) => entry.path)).toEqual([
    first,
    second,
  ])
  mounted.unmount()
  render(area)
  await screen.findByRole('heading', { name: 'Revised load' })
  expect(screen.queryByRole('combobox', { name: 'Analysis report' })).toBeNull()
  const items = runs().getAllByRole('listitem')
  expect(items).toHaveLength(2)
  const latest = within(items[0]).getByRole('button', {
    name: 'Run 2 · Revised load',
  })
  expect(latest).toHaveAttribute('aria-pressed', 'true')
  expect(items[1]).toContainElement(firstRun())
  fireEvent.click(firstRun())
  await screen.findByRole('heading', { name: 'Original load' })
  expect(firstRun()).toHaveAttribute('aria-pressed', 'true')
  expect(latest).toHaveAttribute('aria-pressed', 'false')
})

it('refreshes a stale cloud run list when the turn ends and ignores unrelated reports while waiting', async () => {
  const {
    projects,
    opening,
    exchanges,
    controller,
    sendOrQueue,
    readFile,
    readDirectory,
    checkForUpdates,
    createFile,
  } = setup('cloud-id')
  exchanges.length = 0
  fireEvent.click(screen.getByRole('button', { name: 'Ask Zookeeper' }))
  const target = requestFolder(sendOrQueue.mock.calls[0][0])
  const run = target.slice('analysis/'.length, -1)
  const analysis = '/Bracket/analysis'
  readDirectory.mockImplementation(async (path) => {
    if (path === analysis) return [run, job]
    if (path === analysis + '/' + run) return [job]
    return ['report.md']
  })
  readFile.mockImplementation(async (path) =>
    new TextEncoder().encode(
      path === folder + 'report.md'
        ? '# Link: static pull'
        : '# Link: vertical load'
    )
  )
  act(() => {
    controller.conversationDetails.value = new Map([
      ['example', { status: 'working' }],
    ])
    projects.applyFileMutation(opening, {
      type: 'created',
      path: folder + 'report.md',
    })
  })
  expect(screen.getByText('Continue in Zookeeper')).toBeVisible()
  expect(checkForUpdates).not.toHaveBeenCalled()
  act(() => {
    controller.conversationDetails.value = new Map()
  })
  await screen.findByText('Link: vertical load')
  expect(checkForUpdates).toHaveBeenCalledWith('cloud-id', expect.any(Function))
  expect(
    screen.getByRole('button', { name: 'Run 2 · vertical load · Link' })
  ).toBeInTheDocument()
  expect(
    screen.getByRole('button', { name: 'Run 1 · static pull · Link' })
  ).toBeInTheDocument()
  expect(createFile).not.toHaveBeenCalled()
  const refresh = screen.getByRole('button', { name: 'Refresh analysis runs' })
  checkForUpdates.mockRejectedValueOnce(new Error('Offline'))
  fireEvent.click(refresh)
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Could not refresh'
  )
  expect(projects.listFiles()).toHaveLength(2)
  fireEvent.click(refresh)
  await waitFor(() => expect(refresh).toBeEnabled())
  expect(screen.queryByRole('alert')).toBeNull()
  expect(projects.listFiles()).toHaveLength(2)
})

it('does not import reports from a late refresh after the project changes', async () => {
  const { projects, opening, checkForUpdates, readDirectory } =
    setup('cloud-id')
  fireEvent.click(screen.getByRole('button', { name: 'Ask Zookeeper' }))
  const refresh = screen.getByRole('button', { name: 'Refresh analysis runs' })
  await act(async () => {
    fireEvent.click(refresh)
    expect(checkForUpdates).toHaveBeenCalledTimes(1)
    projects.openProject({
      contents: { name: 'Other', path: '/Other', children: [] },
      metadata: { title: 'Other', readWriteAccess: true },
    })
  })
  expect(opening.signal.aborted).toBe(true)
  expect(readDirectory).not.toHaveBeenCalled()
  expect(projects.listFiles()).toHaveLength(0)
})

it('stops refreshing when Analysis is disabled without closing the project', async () => {
  const { lifetime, opening, checkForUpdates, readDirectory } =
    setup('cloud-id')
  fireEvent.click(screen.getByRole('button', { name: 'Ask Zookeeper' }))
  await act(async () => {
    fireEvent.click(
      screen.getByRole('button', { name: 'Refresh analysis runs' })
    )
    expect(checkForUpdates).toHaveBeenCalledOnce()
    lifetime.abort()
  })
  expect(opening.signal.aborted).toBe(false)
  expect(readDirectory).not.toHaveBeenCalled()
})

it('lets you switch starters without sending or losing your own details', () => {
  const { sendOrQueue } = setup()
  const draft = screen.getByRole('textbox')
  const bending = screen.getByRole('button', { name: 'How far will it bend?' })
  const pressure = screen.getByRole('button', {
    name: 'What’s the pressure drop?',
  })
  const drag = screen.getByRole('button', {
    name: 'How much drag will it create?',
  })
  const details = 'Use the dimensions in main.kcl.'
  fireEvent.change(draft, { target: { value: details } })
  fireEvent.click(bending)
  expect(draft).toHaveFocus()
  expect(screen.getByDisplayValue(/static load/)).toBe(draft)
  fireEvent.click(pressure)
  expect(screen.getByDisplayValue(/inlet and outlet/)).toBe(draft)
  expect(bending).toHaveAttribute('aria-pressed', 'false')
  fireEvent.click(pressure)
  expect(draft).toHaveValue(details)
  fireEvent.click(drag)
  expect(drag).toHaveAttribute('aria-pressed', 'true')
  expect(sendOrQueue).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Ask Zookeeper' }))
  expect(sendOrQueue).toHaveBeenCalledTimes(1)
  const [prompt] = sendOrQueue.mock.calls[0]
  expect(prompt).toContain('drag force')
  expect(prompt).toContain(details)
  expect(prompt).not.toContain('pressure drop')
})

it('keeps an edited starter as custom text when choosing another question', () => {
  setup()
  const draft = screen.getByRole('textbox')
  const bending = screen.getByRole('button', { name: 'How far will it bend?' })
  fireEvent.click(bending)
  const edited = 'How far will this bracket bend under a 10 N load?'
  fireEvent.change(draft, { target: { value: edited } })
  expect(bending).toHaveAttribute('aria-pressed', 'false')
  fireEvent.click(bending)
  fireEvent.click(bending)
  expect(draft).toHaveValue(edited)
})

it('attaches a brief, follows a new project report, and saves only matching images for use without chat', async () => {
  const objectURL = vi.fn(() => 'blob:test')
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = objectURL
      static revokeObjectURL = vi.fn()
    }
  )
  const {
    projects,
    opening,
    mounted,
    area,
    exchanges,
    createFile,
    readFile,
    sendOrQueue,
  } = setup()
  fireEvent.change(screen.getByRole('textbox'), {
    target: { value: 'Check a tip load' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Ask Zookeeper' }))
  expect(sendOrQueue).toHaveBeenCalledTimes(1)
  const [prompt, mode, [brief]] = sendOrQueue.mock.calls[0]
  expect(mode).toBe('mode')
  expect(prompt).toContain('body/main.kcl')
  expect(prompt).toContain('Check a tip load')
  const reader = new FileReader()
  const text = await new Promise<string>((resolve) => {
    reader.onload = () => resolve(String(reader.result))
    reader.readAsText(brief)
  })
  const output = requestFolder(prompt)
  expect(text).toContain(output + '<job_id>/report.md')
  expect(text).toContain('Never edit, rename, delete or replace previous runs')
  const target = '/Bracket/' + output + job + '/'
  expect(text).toContain('![Caption](filename.png)')
  expect(text).toContain('Wait for answers')
  expect(text).toContain('von_mises.obj')
  expect(text).toContain('displacement.obj')
  expect(text).toContain('fields.vtu')
  expect(text).toContain('use_job_execution_artifact')
  expect(text).toContain('Never rerun')
  expect(text).toContain('| Quantity | Result | Location |')
  expect(text).toContain('## Takeaway')
  expect(text.indexOf('## Plots')).toBeLessThan(text.indexOf('## Details'))
  expect(screen.getByText('Continue in Zookeeper')).toBeTruthy()
  exchanges.unshift(
    {
      request: {
        type: 'user',
        content: prompt,
        additional_files: [
          { name: brief.name, mimetype: 'text/plain', data: [] },
        ],
      },
      responses: [],
      deltasAggregated: '',
    },
    {
      request: { type: 'user', content: 'Use 100 N' },
      responses: [],
      deltasAggregated: '',
    }
  )
  act(() => {
    projects.applyFileMutation(opening, {
      type: 'created',
      path: target + 'report.md',
    })
  })
  expect(await screen.findByRole('heading', { name: 'Tip load' })).toBeTruthy()
  expect(
    await screen.findByRole('button', { name: 'Enlarge Stress (MPa)' })
  ).toBeTruthy()
  expect(document.querySelector('img[src^="https:"]')).toBeNull()
  await waitFor(() =>
    expect(createFile).toHaveBeenCalledWith(
      target + 'stress.png',
      Uint8Array.from(png)
    )
  )
  expect(createFile).toHaveBeenCalledTimes(1)
  expect(projects.listFiles().map((entry) => entry.name)).toContain(
    'stress.png'
  )
  mounted.unmount()
  readFile.mockClear()
  render(area)
  await screen.findByRole('button', { name: 'Enlarge Stress (MPa)' })
  expect(readFile).toHaveBeenCalledWith(target + 'stress.png')
  expect(screen.queryByText('Save plots to project')).toBeNull()
})

it('does not send requests for a read-only project or during an active turn', () => {
  const { controller, projects, opening, sendOrQueue } = setup()
  const ask = screen.getByRole('button', { name: 'Ask Zookeeper' })
  act(() => {
    controller.conversationDetails.value = new Map([
      ['example', { status: 'working' }],
    ])
  })
  fireEvent.click(ask)
  act(() => {
    controller.conversationDetails.value = new Map()
    const current = opening.project.peek()
    projects.updateProject(opening, {
      ...current,
      metadata: { ...current.metadata, readWriteAccess: false },
    })
  })
  fireEvent.click(ask)
  expect(sendOrQueue).not.toHaveBeenCalled()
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
  expect(screen.getByText(/Waiting for stress.png/)).toBeVisible()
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
  fireEvent.click(screen.getByRole('button', { name: 'New run' }))
  const draft = screen.getByRole('textbox')
  fireEvent.change(draft, { target: { value: 'Compare the other bore' } })
  const run = screen.getByRole('button', {
    name: 'Run 1 · 4.905 kN static pull · Clevis link · Peak von Mises stress 106.7 MPa',
  })
  expect(run).toHaveAttribute('aria-pressed', 'false')
  fireEvent.click(run)
  expect(
    await screen.findByRole('heading', { name: 'Clevis link' })
  ).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'New run' }))
  expect(screen.getByRole('textbox')).toHaveValue('Compare the other bore')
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
