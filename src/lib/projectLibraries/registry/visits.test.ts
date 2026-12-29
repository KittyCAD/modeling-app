import { projectCatalogEntriesFacet } from '@src/lib/projectLibraries/registry/catalog'
import { fileDestinations } from '@src/lib/projectLibraries/commands/fileDestinations'
import { knownProjects } from '@src/lib/knownProjects/registry'
import { factory, provide, Registry } from 'plankton'
import { expect, it, vi } from 'vitest'
import type { KnownProjects } from '@src/lib/knownProjects/knownProjects'
import projectLibraries from '@src/lib/projectLibraries/registry'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { createArrangement } from '@src/lib/workspaces/layout'
import { homeComposer } from '@src/lib/workspaces/presets'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { createTabActions } from '@src/lib/workspaces/tabActions'
import { createWorkspaceTabs } from '@src/lib/workspaces/tabs'

it('records an opened local folder outside any library only after its workspace commits', async () => {
  let known: KnownProjects
  const registry = new Registry()
  const tabs = createWorkspaceTabs()
  const projects = createProjectSessionService({
    readFile: vi.fn(),
    writeFile: vi.fn(),
  })
  try {
    await registry.configure([
      provide(
        workspaceTabsService,
        Object.assign(
          tabs,
          createTabActions(
            tabs,
            () => undefined,
            () => undefined,
            () => undefined
          )
        )
      ),
      projectLibraries,
      factory({
        dependencies: { current: knownProjects },
        create({ current }) {
          return {
            start() {
              known = current.peek()
            },
          }
        },
      }),
    ])
    const path = '/Other/Part'
    const opening = projects.openProject({
      contents: { name: 'Part', path, children: [] },
      metadata: { title: 'Part', readWriteAccess: true },
    })
    tabs.visitProject(
      { scope: 'project', project: { kind: 'local', path } },
      opening,
      projects.retain
    )
    expect(await known!.inDirectory('/Other')).toEqual([])
    expect(registry.get(projectCatalogEntriesFacet)).toEqual([])
    tabs.connectSelection(() => ({
      entryKey: 'committed',
      tabId: tabs.activeId.value!,
      workspace: homeComposer,
      arrangement: createArrangement(homeComposer),
      select: vi.fn(),
      options: [homeComposer],
    }))
    await expect
      .poll(() => known.inDirectory('/Other'))
      .toEqual([
        { address: { type: 'local', path }, lastOpenedAt: expect.any(Number) },
      ])
    const entries = registry.get(projectCatalogEntriesFacet)
    expect(entries).toMatchObject([{ localProjectPath: path, libraryIds: [] }])
    expect(fileDestinations('/Projects', entries, path)).toEqual([
      { id: 'local:' + path, path, title: 'Part' },
    ])
  } finally {
    await registry.dispose()
    tabs.dispose()
  }
})
