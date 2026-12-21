import { readFileSync } from 'node:fs'
import { it, expect, vi } from 'vitest'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import {
  parseDefinition,
  projectDefinitions,
  saveToProject,
} from '@src/lib/workspaces/projectDefinitions'
import { resolveWorkspace } from '@src/lib/workspaces/matching'
import { area } from '@src/lib/workspaces/presets'
vi.mock('@src/lib/fs-zds', async () => ({
  default: (await import('node:path')).posix,
}))
const example = readFileSync(
  'docs/app/examples/bracket/.zoo/workspaces/manufacturing-review.json',
  'utf8'
)
const project = (path: string) => ({
  metadata: { title: path, readWriteAccess: true },
  contents: {
    name: 'project',
    path,
    children: [
      {
        name: 'review.workspace.json',
        path: path + '/review.workspace.json',
        children: null,
      },
    ],
  },
})
it('loads the example only for its Project and ignores a late read from a previous opening', async () => {
  const late = Promise.withResolvers<Uint8Array>()
  const projects = createProjectSessionService({
    readFile: vi
      .fn()
      .mockReturnValueOnce(late.promise)
      .mockResolvedValue(new TextEncoder().encode(example)),
    writeFile: vi.fn(),
  })
  const shared = projectDefinitions(() => projects.currentSession.value)
  const stop = shared.start()
  const first = projects.openProject(project('/one'))
  const release = projects.retain(first)
  projects.openProject(project('/two'))
  await vi.waitFor(() => expect(shared.candidates.value).toHaveLength(1))
  late.resolve(
    new TextEncoder().encode(
      example.replace('Manufacturing Review', 'Wrong Project')
    )
  )
  await new Promise((resolve) => setTimeout(resolve, 0))
  const pick = (path: string) =>
    resolveWorkspace(shared.candidates.value, {
      tab: {
        scope: 'file',
        file: { project: { kind: 'local', path }, path: 'part.kcl' },
      },
    })
  expect(pick('/one')).toBeUndefined()
  expect(pick('/two')?.label).toBe('Manufacturing Review')
  projects.suspend()
  expect(shared.candidates.value).toEqual([])
  if (typeof release === 'function') release()
  stop()
})
it('publishes a new project file only after writing it and rejects read-only Projects', async () => {
  const writeFile = vi.fn()
  const projects = createProjectSessionService({ readFile: vi.fn(), writeFile })
  const opening = projects.openProject(project('/one'))
  const item = {
    id: 'user.project.test',
    label: 'Team',
    defaultScope: 'project' as const,
    layout: area('files', 'project'),
    defaultVersion: 1,
  }
  const id = await saveToProject(opening, projects, undefined, item)
  const [path, text] = writeFile.mock.calls[0]
  expect(path).toMatch(/^\/one\/.*\.workspace\.json$/)
  expect(parseDefinition(text)).toMatchObject({
    id,
    label: 'Team',
    defaultScope: 'project',
  })
  expect(opening.project.peek().contents.children.map((f) => f.path)).toContain(
    path
  )
  const locked = projects.openProject({
    ...project('/two'),
    metadata: { title: 'Two', readWriteAccess: false },
  })
  expect(await saveToProject(locked, projects, undefined, item)).toBeInstanceOf(
    Error
  )
  expect(writeFile).toHaveBeenCalledTimes(1)
})
it('rejects future versions, broken data and invalid Area scopes', () => {
  expect(
    parseDefinition(example.replace('"version": 1', '"version": 42'))
  ).toBeUndefined()
  expect(
    parseDefinition(
      example
        .replace('"defaultScope": "file"', '"defaultScope": "project"')
        .replace(/"fileRules".*\n/, '')
    )
  ).toBeUndefined()
  expect(parseDefinition('invalid')).toBeUndefined()
})
