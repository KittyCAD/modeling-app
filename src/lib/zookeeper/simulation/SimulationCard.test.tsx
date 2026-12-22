import { coloredSurface } from '@src/lib/zookeeper/simulation/meshViewport'
import { chatAsset } from '@src/lib/zookeeper/simulation/assets'
import { signal } from '@preact/signals-core'
import { Registry } from 'plankton'
import { createFileOperationsScheduler } from '@src/lib/fileSystem/scheduler'
import fsZds, { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { createMemoryFileSystem } from '@src/lib/fs-zds/memory'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { getProjectContents } from '@src/lib/projectSession/next/utils'
import { ProjectZookeeperContext } from '@src/lib/zookeeper/components/ProjectZookeeperContext'
import { projectConversationInputs } from '@src/lib/zookeeper/registry/projectConversationInputs'
import { SimulationCard } from '@src/lib/zookeeper/simulation/SimulationCard'
import type { MlCopilotFile, MlCopilotServerMessage } from '@kittycad/lib'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { ResponsesCard } from '@src/components/ExchangeCard'
import {
  appendReplayMessages,
  type Exchange,
  prependReplayMessages,
} from '@src/lib/zookeeper/zookeeperManagerMachine'
import { readSummary, simulationRuns } from '@src/lib/zookeeper/simulation/run'

const job = crypto.randomUUID()
const directory =
  'analysis/run-1797619106095-' + crypto.randomUUID() + '/' + job
const activity = {
  kind: 'tool',
  call_id: '1',
  name: 'save_analysis',
  status: 'completed',
  ok: true,
  analysis_report_path: directory + '/report.md',
}
const file: MlCopilotFile = {
  name: 'velocity.png',
  mimetype: 'image/png',
  data: [],
  metadata: {
    export_format: 'png',
    execution_job_id: job,
    artifact_id: crypto.randomUUID(),
  },
  attachment_ref: { prompt_id: crypto.randomUUID(), seq: 0, index: 0 },
}
const message = { files: { files: [file] } }
const answer = 'The two outlets have different flows.'
const end = { end_of_stream: { whole_response: answer } }
const encode = (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value))

it('keeps large chat exports downloadable and respects narrower preview limits', async () => {
  const data = new Uint8Array(33 * 1024 * 1024)
  const triangle = new TextEncoder().encode(
    '\nv 0 0 0 1 0 0\nv 1 0 0 0 1 0\nv 0 1 0 0 0 1\nf 1 2 3'
  )
  data.fill('#'.charCodeAt(0))
  data.set(triangle, data.length - triangle.length)
  const exportFile = chatAsset({ name: 'velocity.obj', data })
  await expect(exportFile.read(2 * 1024 * 1024)).rejects.toThrow()
  const bytes = await exportFile.read()
  expect(bytes.length).toBe(data.length)
  const surface = coloredSurface(bytes)
  if (surface instanceof Error) throw surface
  expect(surface.getAttribute('position').count).toBe(3)
  surface.dispose()
})

it('restores one result from paged history, preserves the answer and retrieves deferred plots on demand', () => {
  const latest: Exchange[] = []
  appendReplayMessages(latest, [{ activity }, end].map(encode))
  const [exchange] = prependReplayMessages(
    latest,
    [
      {
        type: 'user',
        content: 'Does the water flow evenly through each outlet?',
      },
      message,
      message,
    ].map(encode)
  )
  const { runs } = simulationRuns(exchange.responses)
  expect(runs).toEqual([{ directory, job, files: [file] }])
  const fetch = vi.fn()
  render(
    <ResponsesCard
      isLastResponse
      items={exchange.responses}
      deltasAggregated={exchange.deltasAggregated}
      onFetchAttachment={fetch}
    />
  )
  expect(screen.getByText(answer)).toBeInTheDocument()
  expect(
    screen.getAllByRole('article', { name: 'Simulation result' })
  ).toHaveLength(1)
  expect(fetch).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('1 file'))
  fireEvent.click(screen.getByText(/Load attachment/))
  expect(fetch).toHaveBeenCalledWith(file.attachment_ref)
})
it('pairs delivery with the right job in either order and keeps repeat saves separate', () => {
  const other = crypto.randomUUID()
  const second = directory.replace(job, other)
  const another = directory.replace('1797619106095', '1797619106096')
  const items = [
    { activity: { ...activity, analysis_report_path: second + '/report.md' } },
    message,
    { activity },
    { activity },
    { activity: { ...activity, analysis_report_path: another + '/report.md' } },
  ]
  const exchanges: Exchange[] = []
  appendReplayMessages(exchanges, items.map(encode))
  expect(simulationRuns(exchanges[0].responses).runs).toEqual([
    { directory: second, job: other, files: [] },
    { directory, job, files: [file] },
    { directory: another, job, files: [] },
  ])
})

it('leaves normal exports and diagnostic attachments alone and ignores lookalike or invalid receipts', () => {
  const normal = { ...file, metadata: { export_format: 'png' } }
  const diagnostic = {
    ...file,
    metadata: { execution_job_id: job, artifact_id: crypto.randomUUID() },
  }
  const malformed = [
    { status: 'started' },
    { ok: false },
    { name: 'save_guide' },
    { kind: 'commentary' },
    { analysis_report_path: '../' + activity.analysis_report_path },
    { analysis_report_path: directory + '/other.md' },
  ]
  const items = [
    ...malformed.map((overrides) => ({
      activity: { ...activity, ...overrides },
    })),
    { end_of_stream: { whole_response: activity.analysis_report_path } },
    { files: { files: [normal, diagnostic] } },
  ]
  const exchanges: Exchange[] = []
  appendReplayMessages(exchanges, items.map(encode))
  expect(simulationRuns(exchanges[0].responses)).toEqual({
    runs: [],
    other: [normal, diagnostic],
  })
  expect(
    simulationRuns([message] satisfies MlCopilotServerMessage[]).runs
  ).toEqual([{ job, files: [file] }])
})

it('only displays complete outlet fractions and matching solver units on a verified solve', () => {
  const report = {
    velocity: { max: 0.013, units: 'm/s' },
    pressure: { max: 1, units: 'bar' },
    ports: {
      supply: { role: 'inlet' },
      north: { role: 'outlet', outlet_flow_fraction: 0.7 },
      south: { role: 'outlet', outlet_flow_fraction: 0.3 },
    },
  }
  const summary = {
    job_id: job,
    execution: { phase: 'solve', return_code: 0 },
    numerical_outcome: 'converged',
    postprocessing: { state: 'succeeded' },
    report,
  }
  expect(readSummary(summary, job)).toEqual({
    peaks: [{ name: 'velocity', max: 0.013 }],
    outlets: [
      { name: 'north', fraction: 0.7 },
      { name: 'south', fraction: 0.3 },
    ],
  })
  expect(readSummary(summary, crypto.randomUUID())).toBeUndefined()
  expect(
    readSummary({ ...summary, numerical_outcome: 'unconverged' }, job)
  ).toBeUndefined()
  expect(
    readSummary({ ...summary, postprocessing: { state: 'failed' } }, job)
  ).toBeUndefined()
  report.ports.north.outlet_flow_fraction = 0.2
  expect(readSummary(summary, job)?.outlets).toEqual([])
})

it('browses an earlier diagnostic and restores the result in this message on close', async ({
  onTestFinished,
}) => {
  await moduleFsViaModuleImport({ type: StorageName.OPFS, options: {} })
  const source = createMemoryFileSystem(fsZds)
  const scheduler = createFileOperationsScheduler(source)
  const projects = createProjectSessionService(scheduler.operations)
  const registry = new Registry()
  vi.stubGlobal('IntersectionObserver', undefined)
  onTestFinished(async () => {
    vi.unstubAllGlobals()
    projects.closeProject()
    await scheduler.dispose()
    await registry.dispose()
  })
  const path = '/Manifold'
  const previous = directory.replace('1797619106095', '1797619106094')
  source.replaceDirectory(path, [
    {
      path: path + '/' + directory + '/report.md',
      data: new TextEncoder().encode('# Pressure test'),
    },
    {
      path: path + '/' + directory + '/summary.json',
      data: encode({
        job_id: job,
        execution: { phase: 'solve', return_code: 0 },
        numerical_outcome: 'converged',
        postprocessing: { state: 'succeeded' },
        report: {
          ports: {
            left: { role: 'outlet', outlet_flow_fraction: 0.6 },
            right: { role: 'outlet', outlet_flow_fraction: 0.4 },
          },
        },
      }),
    },
    {
      path: path + '/' + previous + '/report.md',
      data: new TextEncoder().encode(
        '# Analysis incomplete\n\n## Limits\nNo mesh produced'
      ),
    },
  ])
  const opening = projects.openProject({
    metadata: { title: 'Manifold', readWriteAccess: true },
    contents: await getProjectContents(scheduler.operations, path),
  })
  render(
    <ProjectZookeeperContext.Provider
      value={{
        ...projectConversationInputs(registry),
        opening,
        files: signal(scheduler.operations),
        controller: signal(),
        editor: signal(),
        document: signal(),
      }}
    >
      <SimulationCard run={{ directory, job, files: [] }} />
    </ProjectZookeeperContext.Provider>
  )
  const dialog = screen.getByRole('dialog')
  Object.assign(dialog, { showModal: vi.fn(), show: vi.fn(), close: vi.fn() })
  expect(screen.queryByRole('navigation')).toBeNull()
  const details = screen.getByRole('button', {
    name: 'Result details and 2 files',
  })
  expect(details).toHaveAttribute('aria-expanded', 'false')
  fireEvent.click(details)
  expect(await screen.findByText('left 60.0%')).toBeInTheDocument()
  expect(screen.getByText('right 40.0%')).toBeInTheDocument()
  fireEvent.click(details)
  expect(screen.queryByText('Outlet flow')).toBeNull()
  const opener = await screen.findByText('View project runs')
  opener.focus()
  fireEvent.click(opener)
  const older = await screen.findByRole('button', {
    name: /Analysis incomplete/,
  })
  expect(
    screen.getByRole('button', { name: /In this message/ })
  ).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(older)
  expect(older).toHaveAttribute('aria-pressed', 'true')
  expect(await screen.findByText('No mesh produced')).toBeInTheDocument()
  const close = screen.getByRole('button', { name: 'Close expanded view' })
  close.focus()
  fireEvent.click(close)
  expect(screen.queryByText('No mesh produced')).toBeNull()
  await waitFor(() =>
    expect(screen.getByText('View project runs')).toHaveFocus()
  )
  fireEvent.click(screen.getByText('View project runs'))
  expect(
    await screen.findByRole('button', { name: /Pressure test/ })
  ).toHaveAttribute('aria-pressed', 'true')
})
