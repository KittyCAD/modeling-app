import '@src/lib/projectSession/next/testFeature'
import { Registry, slot } from 'plankton'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { expect, it, vi } from 'vitest'
import projectExplorer from '@src/lib/projectExplorer/registry'
import apiAccount from '@src/lib/apiAccount/registry'
import workspaces from '@src/lib/workspaces/registry'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { createArrangement } from '@src/lib/workspaces/layout'
import { area } from '@src/lib/workspaces/presets'

it('keeps a Tab and its draft when the provider of a placed Area is replaced', async ({
  onTestFinished,
}) => {
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  const features = slot([projectExplorer])
  await registry.configure([workspaces, features])
  const tabs = registry.required(workspaceTabsService)
  const { areas, companions } = tabs.library
  const projects = createProjectSessionService({
    readFile: vi.fn(),
    writeFile: vi.fn(),
  })
  const opening = projects.openProject({
    contents: { name: 'Example', path: '/example', children: [] },
    metadata: { title: 'Example', readWriteAccess: true },
  })
  tabs.visitProject(
    { scope: 'project', project: { kind: 'local', path: '/example' } },
    opening,
    projects.retain
  )
  projects.suspend()
  const id = tabs.activeId.value
  if (!id) throw new Error('Expected a project Tab')
  const layout = area('tree', 'project', 'files')
  const draft = tabs.arrangement(id, 'project', () =>
    createArrangement({
      id: 'project',
      label: 'Project',
      defaultScope: 'project',
      defaultVersion: 1,
      layout,
    })
  )
  draft.begin()
  expect(areas.value.map((a) => a.id)).toEqual(['files'])
  expect(companions.value.map((c) => c.id)).toEqual(['files.project'])
  await registry.replace(features, [apiAccount])
  expect(areas.value.map((a) => a.id)).toEqual(['api.tokens', 'api.usage'])
  expect(companions.value).toEqual([])
  await registry.replace(features, [projectExplorer])
  const retained = registry.required(workspaceTabsService)
  expect(retained).toBe(tabs)
  expect(retained.activeId.value).toBe(id)
  expect(opening.signal.aborted).toBe(false)
  expect(
    retained.arrangement(id, 'project', () => {
      throw new Error('Lost draft')
    })
  ).toBe(draft)
  expect(draft.arranging.value).toBe(true)
  expect(draft.get()).toEqual(layout)
  expect(areas.value.map((a) => a.id)).toEqual(['files'])
  expect(companions.value.map((c) => c.id)).toEqual(['files.project'])
  await registry.configure([])
  expect(opening.signal.aborted).toBe(true)
})
