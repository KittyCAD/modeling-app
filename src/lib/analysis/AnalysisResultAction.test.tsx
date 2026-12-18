import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { useSignals } from '@preact/signals-react/runtime'
import { analysisLinks } from '@src/lib/analysis/AnalysisResultAction'
import analysis from '@src/lib/analysis/registry'
import { createFileOperationsScheduler } from '@src/lib/fileSystem/scheduler'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import nodeFileSystem from '@src/lib/fs-zds/nodefs'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import {
  createArrangement,
  type Layout,
  leaves,
} from '@src/lib/workspaces/layout'
import { area } from '@src/lib/workspaces/presets'
import {
  workspaceAreasFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { createTabActions } from '@src/lib/workspaces/tabActions'
import { currentTabArea, showTabArea } from '@src/lib/workspaces/tabArea'
import { createWorkspaceTabs } from '@src/lib/workspaces/tabs'
import { projectResultActionsFacet } from '@src/lib/zookeeper/registry/contract'
import {
  appendReplayMessages,
  type Exchange,
} from '@src/lib/zookeeper/zookeeperManagerMachine'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { provide, Registry, slot } from 'plankton'
import { afterEach, beforeAll, expect, it, onTestFinished, vi } from 'vitest'

vi.mock('@src/lib/boot', () => ({}))
vi.mock('@src/lib/wasm_lib_wrapper', () => ({}))
beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const job = '28a82b0d-521c-4fbd-9a04-8058b8737662'
const first = 'run-1797620318762-27d9bda9-5a58-4be0-b70b-a9cbe30f137b/' + job
const last = 'run-1797620318774-78b541b6-0e5b-422d-a5e5-5b5821fad30c/' + job
const path = (id: string) => 'analysis/' + id + '/report.md'
const receipt = (id: string, extra = {}) => ({
  activity: {
    kind: 'tool',
    name: 'save_analysis',
    status: 'completed',
    ok: true,
    call_id: 'call-1',
    analysis_report_path: path(id),
    ...extra,
  },
})
const final = (text: string) => ({ end_of_stream: { whole_response: text } })
function replay(...messages: unknown[]) {
  const turns: Exchange[] = []
  appendReplayMessages(
    turns,
    messages.map((message) => new TextEncoder().encode(JSON.stringify(message)))
  )
  return turns
}

it('prefers completed save receipts, deduplicates replay and never links failed, streaming or unrelated work', () => {
  const ids = (...messages: unknown[]) => [
    ...analysisLinks(replay(...messages)[0]).ids,
  ]
  expect(ids(receipt(first), receipt(first), final(path(last)))).toEqual([
    first,
  ])
  expect(ids(receipt(first), receipt(last), final('done'))).toEqual([
    first,
    last,
  ])
  for (const extra of [
    { status: 'started' },
    { ok: false },
    { ok: undefined },
    { call_id: '' },
    { analysis_report_path: '../' + path(first) },
  ]) {
    expect(ids(receipt(first, extra), final(path(last)))).toEqual([])
  }
  const legacy = { analysis_report_path: undefined }
  const start = receipt(first, { ...legacy, status: 'started' })
  const saved = receipt(first, legacy)
  expect(ids(start, saved, final(path(first)))).toEqual([first])
  for (const extra of [{ ok: false }, { status: 'started' }]) {
    const other = receipt(last, { ...legacy, call_id: 'call-2', ...extra })
    expect(ids(start, saved, other, final(path(last)))).toEqual([])
    expect(ids(receipt(first), other, final(path(last)))).toEqual([first])
  }
  expect(ids(receipt(first, { name: 'read_project_file' }))).toEqual([])
  expect(ids(final('What is pressure?'))).toEqual([])
  expect(ids(final('analysis/' + job + '/report.md'))).toEqual([])
  expect(
    ids(
      final(
        '../' +
          path(first) +
          ' https://host/' +
          path(last) +
          ' ' +
          path(first) +
          '.bak'
      )
    )
  ).toEqual([])
  expect(
    ids(final('[Report](' + path(first) + ') and ' + path(first) + '.'))
  ).toEqual([first])
  expect(
    analysisLinks({ responses: [], deltasAggregated: path(first) }).ids.size
  ).toBe(0)
})

const chat = area('chat', 'project', 'ttc')
const collapsed: Layout = {
  kind: 'split',
  id: 'main',
  direction: 'horizontal',
  sizes: [30, 45, 25],
  children: [
    area('saved', 'project', 'analysis', true),
    area('model', 'file', 'kcl.modeling'),
    chat,
  ],
}
async function setup(layout: Layout = collapsed) {
  const root = await mkdtemp(join(tmpdir(), 'analysis-link-'))
  const scheduler = createFileOperationsScheduler(nodeFileSystem.impl)
  const projects = createProjectSessionService(scheduler.operations)
  const opening = projects.openProject({
    contents: { path: root, name: 'Fixture', children: [] },
    metadata: { title: 'Fixture', readWriteAccess: true },
  })
  const tabs = createWorkspaceTabs()
  tabs.visitProject(
    { scope: 'project', project: { kind: 'local', path: root } },
    opening,
    projects.retain
  )
  const current = createArrangement(
    {
      id: 'modeling',
      label: 'Design',
      defaultScope: 'file',
      defaultVersion: 1,
      layout,
    },
    undefined,
    { getItem: () => null, setItem: vi.fn() }
  )
  tabs.library.active.value = current
  const registry = new Registry()
  const extensions = slot([])
  onTestFinished(async () => {
    cleanup()
    await registry.dispose()
    projects.closeProject()
    await scheduler.dispose()
    await rm(root, { recursive: true, force: true })
  })
  await registry.configure([
    extensions,
    provide(workspaceTabsService, {
      ...tabs,
      ...createTabActions(
        tabs,
        () => undefined,
        () => undefined,
        () => undefined
      ),
    }),
    provide(projectSessionService, projects),
    provide(fileOperationsService, scheduler.operations),
  ])
  await registry.replace(extensions, analysis)
  const save = async (id: string, text: string) => {
    const file = join(root, path(id))
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, text)
    act(() => {
      projects.applyFileMutation(opening, { type: 'created', path: file })
    })
  }
  const actions = registry.observe(projectResultActionsFacet)
  const areas = registry.observe(workspaceAreasFacet)
  const onOpen = vi.fn()
  function Host({ turns }: { turns: Exchange[] }) {
    useSignals()
    const result = areas.value.find((item) => item.id === 'analysis')
    return (
      <>
        {turns.map((exchange) => (
          <div
            key={
              exchange.request?.type === 'user'
                ? exchange.request.content
                : exchange.deltasAggregated
            }
          >
            {actions.value.map(({ id, Component }) => (
              <Component
                key={id}
                opening={opening}
                exchange={exchange}
                onOpen={onOpen}
              />
            ))}
          </div>
        ))}
        {result?.scope === 'project' &&
          leaves(current.get())
            .filter((item) => item.areaId === 'analysis' && !item.collapsed)
            .map((item) => (
              <section key={item.id} data-area-id={item.id}>
                <result.Component opening={opening} />
              </section>
            ))}
      </>
    )
  }
  return {
    current,
    projects,
    tabs,
    opening,
    save,
    Host,
    onOpen,
    remove: () => registry.replace(extensions, []),
  }
}
const buttons = () =>
  screen.findAllByRole('button', { name: 'Open in Analysis' })
const turns = replay(
  { type: 'user', content: 'Analyze this' },
  receipt(first),
  final('Done'),
  { type: 'user', content: 'Repeat analysis' },
  receipt(last),
  final('Done')
)
it('opens an older saved result with a reused job ID, reuses its placement and preserves other panes', async () => {
  const { current, Host, save, onOpen, remove } = await setup()
  await save(first, '# Earlier')
  await save(last, '# Latest')
  render(<Host turns={turns} />)
  const [older, newer] = await buttons()
  fireEvent.click(older)
  await screen.findByRole('heading', { name: 'Earlier' })
  expect(current.reveal.peek()?.placementId).toBe('saved')
  expect(current.get()).toEqual({
    ...collapsed,
    children: [
      area('saved', 'project', 'analysis'),
      ...leaves(collapsed).slice(1),
    ],
  })
  fireEvent.click(newer)
  await screen.findByRole('heading', { name: 'Latest' })
  fireEvent.click(older)
  await screen.findByRole('heading', { name: 'Earlier' })
  expect(onOpen).toHaveBeenCalledTimes(3)
  expect(
    leaves(current.get()).filter((item) => item.areaId === 'analysis')
  ).toHaveLength(1)
  await act(async () => {
    await remove()
  })
  expect(screen.queryByRole('button', { name: 'Open in Analysis' })).toBeNull()
})

it('creates one missing pane only after the referenced file arrives and stays in the active project', async () => {
  const { current, Host, save, projects } = await setup(chat)
  render(<Host turns={replay(final(path(first)))} />)
  expect(screen.queryByRole('button', { name: 'Open in Analysis' })).toBeNull()
  await save(first, '# Replayed')
  const [open] = await buttons()
  act(() => {
    current.begin()
  })
  expect(open).toBeDisabled()
  act(() => {
    current.cancel()
  })
  fireEvent.click(open)
  await screen.findByRole('heading', { name: 'Replayed' })
  expect(leaves(current.get())).toEqual([
    expect.objectContaining({ areaId: 'analysis' }),
    chat,
  ])
  act(() => {
    projects.suspend()
  })
  expect(open).toBeDisabled()
})

it('does not open a different result when a structured path is absent, empty, or the tab changes during verification', async () => {
  const { current, Host, save, tabs, opening, onOpen } = await setup(chat)
  await save(last, '')
  render(<Host turns={turns} />)
  const [absent, empty] = await buttons()
  expect(absent).toBeDisabled()
  fireEvent.click(empty)
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not read')
  const waiting = Promise.withResolvers<string>()
  const read = vi
    .spyOn(opening.files, 'read')
    .mockReturnValueOnce(waiting.promise)
  fireEvent.click(empty)
  await waitFor(() => expect(read).toHaveBeenCalled())
  act(() => {
    tabs.activeId.value = undefined
  })
  await act(async () => waiting.resolve('# Late'))
  expect(onOpen).not.toHaveBeenCalled()
  expect(current.get()).toEqual(chat)
})

it('numbers multiple results like the picker and keeps the temporary chat in place', async () => {
  const { current, Host, save } = await setup(
    area('model', 'file', 'kcl.modeling')
  )
  showTabArea(current, chat)
  await save(first, '# Earlier')
  await save(last, '# Latest')
  render(
    <Host
      turns={replay(
        receipt(first),
        receipt(last),
        receipt(first),
        final('Both saved')
      )}
    />
  )
  const older = await screen.findByRole('button', {
    name: 'Open in Analysis · Run 1',
  })
  expect(
    screen.getByRole('button', { name: 'Open in Analysis · Run 2' })
  ).toBeEnabled()
  fireEvent.click(older)
  await screen.findByRole('heading', { name: 'Earlier' })
  expect(currentTabArea(current)).toEqual(chat)
  expect(
    leaves(current.get()).filter((item) => item.areaId === 'analysis')
  ).toHaveLength(1)
})
