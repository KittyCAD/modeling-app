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
} from '@testing-library/react'
import { Registry, slot } from 'plankton'
import type { ContextType } from 'react'
import { Mesh, WebGLRenderer } from 'three'
import { afterEach, expect, it, vi } from 'vitest'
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
  designTools,
  modeling,
} from '@src/lib/workspaces/presets'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import { ProjectZookeeperContext } from '@src/lib/zookeeper/components/ProjectZookeeperContext'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'

vi.mock('@src/lib/boot', () => ({}))
vi.mock('@src/lib/wasm_lib_wrapper', () => ({}))
vi.mock('@src/lib/fs-zds', async () => ({
  default: (await import('node:path')).posix,
}))

afterEach(() => {
  cleanup()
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
  expect(areas.value).toMatchObject([{ id: 'analysis', scope: 'project' }])
  expect(buttons.value).toMatchObject([{ id: 'analysis.open' }])
  const design = designLayout('file')
  expect(showAnalysis(design)).toBe(design)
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
    children: [stack, { areaId: 'ttc' }],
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
  expect(areas.value).toMatchObject([{ id: 'analysis', scope: 'project' }])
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

function setup() {
  const createFile = vi.fn(async () => {})
  const operations = {
    stat: async () => ({ kind: 'file' }),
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
  const area = (
    <AnalysisArea
      opening={opening}
      active={active}
      operations={operations}
      projects={projects}
      Files={() => null}
    />
  )
  const mounted = render(
    <ProjectZookeeperContext.Provider value={chat}>
      {area}
    </ProjectZookeeperContext.Provider>
  )
  return {
    opening,
    projects,
    area,
    mounted,
    exchanges,
    createFile,
    readFile,
    sendOrQueue,
    controller,
  }
}

it('switches the same colored result between faces and wireframe without a solid underlay', async () => {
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
  expectMode(false)
  fireEvent.click(mesh)
  expectMode(true)
  fireEvent.click(screen.getByRole('button', { name: 'Displacement' }))
  expectMode(true)
  fireEvent.click(faces)
  expectMode(false)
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
  expect(text).toContain('analysis/<job_id>/report.md')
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
      path: folder + 'report.md',
    })
  })
  expect(await screen.findByRole('heading', { name: 'Tip load' })).toBeTruthy()
  expect(
    await screen.findByRole('button', { name: 'Enlarge Stress (MPa)' })
  ).toBeTruthy()
  expect(document.querySelector('img[src^="https:"]')).toBeNull()
  await waitFor(() =>
    expect(createFile).toHaveBeenCalledWith(
      folder + 'stress.png',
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
  expect(readFile).toHaveBeenCalledWith(folder + 'stress.png')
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
  expect(screen.getByText('4.905 kN static pull')).toBeVisible()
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
  const details = screen.getByText('Full report')
  expect(details.closest('details')).not.toHaveAttribute('open')
  expect(screen.queryByText(/0123456789abcdef/)).toBeNull()
  fireEvent.click(details)
  expect(await screen.findByText('−4,905 N')).toBeVisible()
  expect(screen.getByText(/0123456789abcdef/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Export full PDF' }))
  await waitFor(() => expect(download).toHaveBeenCalledTimes(2))
  expect(generate.mock.calls[1][0].details).toBe(report)
  expect(createFile).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'New analysis' }))
  expect(screen.getByRole('textbox')).toBeVisible()
  fireEvent.change(screen.getByRole('combobox', { name: 'Analysis report' }), {
    target: { value: job },
  })
  expect(
    await screen.findByRole('heading', { name: 'Clevis link' })
  ).toBeVisible()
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
  expect(screen.queryByText('Full report')).toBeNull()
})
