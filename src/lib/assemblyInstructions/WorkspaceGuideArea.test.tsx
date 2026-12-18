import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { signal } from '@preact/signals-core'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import WorkspaceGuideArea from '@src/lib/assemblyInstructions/WorkspaceGuideArea'
import { ChooseAssemblyProject } from '@src/lib/assemblyInstructions/GuideWelcome'
import type { FileStat } from '@src/lib/fileSystem/fileOperations'
import type { PageEngine } from '@src/lib/javascriptPages/engine'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { createProjectSources } from '@src/lib/projectSession/next/sources'
import { webSafePathSplit } from '@src/lib/pathUtils'
import { Themes } from '@src/lib/theme'

vi.mock('@src/lib/boot', () => ({}))
vi.mock('@src/lib/wasm_lib_wrapper', () => ({}))
vi.mock('@src/lib/fs-zds', async () => ({
  default: (await import('node:path')).posix,
}))
vi.mock('@src/lib/assemblyInstructions/model', () => ({
  readAssembly: async () => ({
    dispose: vi.fn(),
    parts: new Map([['pin', {}]]),
  }),
}))

afterEach(cleanup)

const index = (name: string, model = '../../main.kcl') =>
  '# ' + name + '\n\n[Assembly](' + model + ')\n\n1. [Fit](steps/fit.md)'
const history = () =>
  screen.getByRole('combobox', { name: 'Saved assembly guides' })
const choose = (path: string) =>
  fireEvent.change(history(), {
    target: { value: '/model/instructions/' + path },
  })
const refresh = () =>
  fireEvent.click(
    screen.getByRole('button', { name: 'Refresh assembly guides' })
  )

function setup(projectId = 'a') {
  const files = new Map<string, string>()
  const readFile = vi.fn(async (path: string) => {
    const value = files.get(path)
    if (value === undefined) throw new Error('Missing ' + path)
    return new TextEncoder().encode(value)
  })
  const writeFile = vi.fn()
  const projects = createProjectSessionService({ readFile, writeFile })
  const opening = projects.openProject({
    contents: { path: '/model', name: 'Model', children: [] },
    storage: { type: 'cloud', projectId },
    metadata: { title: 'Model', readWriteAccess: false },
  })
  const storage = createProjectSources(
    () => projects,
    () => []
  )
  function publish(name: string, value: string) {
    const path = '/model/' + name
    files.set(path, value)
    expect(
      projects.applyFileMutation(opening, { type: 'created', path })
    ).toBeUndefined()
  }
  const operations = {
    exists: async (path: string) =>
      [...files.keys()].some((key) => key.startsWith(path + '/')),
    stat: async (path: string): Promise<FileStat> => ({
      kind: files.has(path) ? 'file' : 'directory',
      device: 0,
      inode: 0,
      size: 0,
      accessedAt: 0,
      modifiedAt: 0,
      changedAt: 0,
      createdAt: 0,
    }),
    readDirectory: async (path: string) => [
      ...new Set(
        [...files.keys()]
          .filter((key) => key.startsWith(path + '/'))
          .map((key) => webSafePathSplit(key.slice(path.length + 1))[0])
      ),
    ],
  }
  const cloud = {
    checkForUpdates: vi.fn(async () => ({ changed: false, refreshed: false })),
  }
  const engine: PageEngine = {
    geometry: vi.fn(async () => ({
      bytes: new Uint8Array(),
      owners: new Map(),
    })),
    revision: signal('1'),
    execute: vi.fn(async () => ({
      page: { blocks: [{ text: 'Saved JavaScript guide' }] },
    })),
    preferences: signal({
      theme: Themes.Light,
      viewportRendering: 'default',
      enableSSAO: false,
      backfaceColor: '',
      highlightEdges: false,
      fixedSizeGrid: false,
    } as const),
  }
  const pane = (
    <WorkspaceGuideArea
      {...{ opening, projects, engine, storage, operations, cloud }}
    />
  )
  return {
    pane,
    publish,
    files,
    readFile,
    writeFile,
    cloud,
    engine,
    projects,
    opening,
  }
}

it('explains where to request a guide without showing a second prompt or a send action', async () => {
  const view = render(<ChooseAssemblyProject />)
  expect(screen.getByRole('status')).toHaveTextContent('Open a project')
  view.rerender(setup().pane)
  expect(await screen.findByText(/Zookeeper in chat/)).toBeVisible()
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(
    screen
      .getAllByRole('button')
      .map((button) => button.getAttribute('aria-label'))
  ).toEqual(['Refresh assembly guides'])
})

it('discovers new indexes, skips incomplete directories and reopens older guides without chat or write access', async () => {
  const { pane, publish, writeFile } = setup()
  publish(
    'instructions/guide-2/steps/fit.md',
    'Fit the pin\n\n| Part | Quantity |\n| --- | --- |\n| Dowel | 2 |'
  )
  const view = render(pane)
  expect(await screen.findByText('No assembly guides yet')).toBeVisible()
  act(() => publish('instructions/guide-2/guide.md', index('Bracket')))
  expect(screen.getByText('Opening guide…')).toBeVisible()
  expect(await screen.findByText('Fit the pin')).toBeVisible()
  act(() => {
    publish('instructions/guide-8/steps/1.md', 'Install the bearing')
    publish('instructions/guide-8/steps/2.md', 'Check the fit')
    publish(
      'instructions/guide-8/guide.md',
      '# Engine\n\n[Assembly](../../main.kcl)\n\n1. [Fit](steps/1.md)\n2. [Check](steps/2.md)'
    )
    publish('instructions/guide-9/steps/1.md', 'Not ready')
  })
  expect(await screen.findByText('Install the bearing')).toBeVisible()
  expect(screen.getByText('Check the fit')).toBeVisible()
  expect(screen.getAllByRole('option')).toHaveLength(2)
  choose('guide-2/guide.md')
  expect(await screen.findByText('Fit the pin')).toBeVisible()
  expect(screen.getByRole('row', { name: 'Dowel 2' })).toBeVisible()
  expect(
    screen.queryByRole('button', {
      name: /new guide|ask|generate|send|prompt/i,
    })
  ).toBeNull()
  view.unmount()
  render(pane)
  expect(await screen.findByText('Install the bearing')).toBeVisible()
  expect(writeFile).not.toHaveBeenCalled()
})

it('rescans storage for unannounced files and updates a changed step, preserving history after a failed refresh', async () => {
  const { files, pane, cloud, writeFile } = setup()
  const view = render(pane)
  expect(await screen.findByText('No assembly guides yet')).toBeVisible()
  const root = '/model/instructions/guide-2/'
  files.set(root + 'guide.md', index('Bracket'))
  files.set(root + 'steps/fit.md', 'Before')
  refresh()
  expect(await screen.findByText('Before')).toBeVisible()
  expect(cloud.checkForUpdates).toHaveBeenCalledWith('a', expect.any(Function))
  files.set(root + 'steps/fit.md', 'After')
  refresh()
  expect(await screen.findByText('After')).toBeVisible()
  cloud.checkForUpdates.mockRejectedValueOnce(new Error('Offline'))
  refresh()
  expect(await screen.findByRole('alert')).toHaveTextContent('Offline')
  expect(screen.getByText('After')).toBeVisible()
  view.unmount()
  render(pane)
  expect(await screen.findByText('After')).toBeVisible()
  expect(cloud.checkForUpdates).toHaveBeenCalledTimes(3)
  expect(writeFile).not.toHaveBeenCalled()
})

it('rereads the selected guide when a project file changes without a new index', async () => {
  const { pane, publish, projects, opening, files } = setup()
  publish('instructions/guide-2/steps/fit.md', 'Before')
  publish('instructions/guide-2/guide.md', index('Bracket'))
  render(pane)
  expect(await screen.findByText('Before')).toBeVisible()
  files.set('/model/instructions/guide-2/steps/fit.md', 'After')
  const project = opening.project.peek()
  act(() => {
    projects.updateProject(opening, {
      ...project,
      contents: { ...project.contents },
    })
  })
  expect(await screen.findByText('After')).toBeVisible()
  expect(screen.getAllByRole('option')).toHaveLength(1)
})

it('handles invalid and missing steps and retries after a repair', async () => {
  const { publish, pane, files } = setup()
  publish('instructions/guide.md', index('Original', '../main.kcl'))
  render(pane)
  expect(await screen.findByRole('alert')).toHaveTextContent('Missing')
  files.set('/model/instructions/steps/fit.md', '```zoo-scene\n{bad}\n```')
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  expect(await screen.findByText(/invalid JSON/)).toBeVisible()
  files.set('/model/instructions/steps/fit.md', 'Repaired')
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  expect(await screen.findByText('Repaired')).toBeVisible()
})

it('ignores a late result from a different cloud project at the same path', async () => {
  const a = setup()
  const b = setup('b')
  const pending = Promise.withResolvers<Uint8Array<ArrayBuffer>>()
  a.publish('instructions/guide.md', index('Original', '../main.kcl'))
  a.readFile.mockReturnValue(pending.promise)
  const view = render(a.pane)
  await waitFor(() => expect(a.readFile).toHaveBeenCalled())
  view.rerender(b.pane)
  await act(async () => {
    pending.resolve(new TextEncoder().encode('stale'))
  })
  expect(screen.getByText('No assembly guides yet')).toBeVisible()
  expect(screen.queryByRole('alert')).toBeNull()
})

it('reads the original JavaScript fallback until a Markdown index is saved', async () => {
  const { pane, publish } = setup()
  publish('instructions/assembly.js', 'stored script')
  render(pane)
  expect(await screen.findByText('Saved JavaScript guide')).toBeVisible()
  act(() => {
    publish('instructions/steps/fit.md', 'Updated instructions')
    publish('instructions/guide.md', index('Original', '../main.kcl'))
  })
  expect(await screen.findByText('Updated instructions')).toBeVisible()
  expect(screen.getAllByRole('option')).toHaveLength(1)
})

it('renders the saved engine scenes and navigates its legacy JSON steps from history', async () => {
  const { pane, publish, engine } = setup()
  const root = 'e2e/fixtures/assembly-instructions'
  function copy(path: string) {
    publish(path, readFileSync(join(root, path), 'utf8'))
  }
  copy('engine.kcl')
  copy('instructions/guide.md')
  for (const folder of ['instructions/steps', 'instructions/engine'])
    for (const name of readdirSync(join(root, folder)))
      copy(folder + '/' + name)
  render(pane)
  expect(await screen.findByText('Seat the main bearing')).toBeVisible()
  await waitFor(() =>
    expect(
      screen.getAllByRole('img', { name: /3D assembly/ }).length
    ).toBeGreaterThanOrEqual(7)
  )
  expect(engine.geometry).toHaveBeenCalledWith(
    expect.objectContaining({ src: '/model/engine.kcl' })
  )
  choose('engine/guide.json')
  const steps = await screen.findByRole('combobox', { name: 'Assembly step' })
  fireEvent.change(steps, { target: { value: '010-seat-bearing.json' } })
  expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: 'Next step' }))
  expect(
    screen.getByRole('heading', { name: 'Install the crankshaft' })
  ).toBeVisible()
  expect(screen.queryByRole('textbox')).toBeNull()
})
