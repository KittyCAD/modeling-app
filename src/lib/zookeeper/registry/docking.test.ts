import { Registry, slot } from 'plankton'
import { expect, it, vi } from 'vitest'
import {
  createArrangement,
  leaves,
  type Workspace,
} from '@src/lib/workspaces/layout'
import { area, homeComposer } from '@src/lib/workspaces/presets'
import {
  workspaceVisibility,
  workspaceVisibilityService,
} from '@src/lib/workspaces/registry/visibility'
import zookeeper from '@src/lib/zookeeper/registry/legacy'
import {
  isDictating,
  discardDictation,
} from '@src/lib/zookeeper/components/ComposerDictation'

vi.mock('@src/lib/zookeeper/registry/runtime', () => ({
  zookeeperRuntimeRegistryItem: [],
}))
vi.mock('@src/lib/zookeeper/components/ComposerDictation', () => ({
  isDictating: vi.fn(() => false),
  discardDictation: vi.fn(),
}))

const files = area('files', 'project')
const project: Workspace = {
  id: 'test-project',
  defaultScope: 'project',
  label: 'Project',
  defaultVersion: 1,
  layout: files,
}

it('docks Zookeeper once on project entry and honors removal on the next visit', async () => {
  await using registry = new Registry()
  const extension = slot([zookeeper])
  await registry.configure([workspaceVisibility, extension])
  const visibility = registry.required(workspaceVisibilityService)
  const data = new Map<string, string>()
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
  }
  const first = createArrangement(project, undefined, storage)
  const detach = visibility.attach(first)
  expect(visibility.isOpen('ttc')).toBe(true)
  first.begin()
  first.set(files)
  first.submit()
  expect(first.get()).toEqual(files)
  detach()
  const reopened = createArrangement(project, undefined, storage)
  visibility.attach(reopened)
  expect(leaves(reopened.get())).toEqual([
    files,
    expect.objectContaining({ areaId: 'ttc', collapsed: true }),
  ])
  await registry.replace(extension, [])
  const another = createArrangement(project, undefined, storage)
  another.set(files)
  visibility.attach(another)
  expect(another.get()).toEqual(files)
})

it('reveals chat while dictating across Workspaces and only stops on a committed collapse', async () => {
  await using registry = new Registry()
  await registry.configure([workspaceVisibility, zookeeper])
  const visibility = registry.required(workspaceVisibilityService)
  const home = createArrangement(homeComposer)
  visibility.attach(home)
  expect(home.get()).toEqual(homeComposer.layout)
  const workspace = createArrangement({
    ...project,
    id: 'user.project.dictating',
    layout: area('chat', 'project', 'ttc', true),
  })
  vi.mocked(isDictating).mockReturnValueOnce(true)
  vi.mocked(discardDictation).mockClear()
  visibility.attach(workspace)
  expect(visibility.isOpen('ttc')).toBe(true)
  workspace.begin()
  visibility.setOpen({ id: 'ttc', scope: 'project' }, false)
  expect(discardDictation).not.toHaveBeenCalled()
  workspace.submit()
  expect(discardDictation).toHaveBeenCalledOnce()
})

it('keeps a previously removed chat collapsed when loading an older saved layout', async () => {
  await using registry = new Registry()
  await registry.configure([workspaceVisibility, zookeeper])
  const saved = JSON.stringify({
    version: 4,
    workspace: project.id,
    defaultVersion: project.defaultVersion,
    root: files,
    removedComposer: true,
    statusBar: { start: [], end: [], hidden: [] },
  })
  const arrangement = createArrangement(project, undefined, {
    getItem: () => saved,
    setItem: () => {},
  })
  registry.required(workspaceVisibilityService).attach(arrangement)
  expect(leaves(arrangement.get())).toEqual([
    files,
    expect.objectContaining({ areaId: 'ttc', collapsed: true }),
  ])
})
