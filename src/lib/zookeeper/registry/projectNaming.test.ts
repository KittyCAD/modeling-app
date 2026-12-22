import { Registry, contribute, provide } from 'plankton'
import { it, expect, onTestFinished, vi } from 'vitest'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import {
  homeProjectActionsService,
  homeProjectEntriesFacet,
  type HomeProjectActionsService,
} from '@src/registry/contracts/homeProjects'
import { projectCommandsFacet } from '@src/lib/zookeeper/registry/contract'
import { projectNaming } from '@src/lib/zookeeper/registry/projectNaming'
import { ClientCommandError } from '@src/lib/zookeeper/clientCommands'

async function start() {
  const registry = new Registry()
  const projects = createProjectSessionService(testFileOperations)
  const title = 'Untitled 12345678'
  const opening = projects.openProject({
    contents: { name: 'untitled-12345678', path: '/project', children: [] },
    metadata: { title, readWriteAccess: true },
  })
  onTestFinished(async () => {
    projects.closeProject()
    await registry.dispose()
  })
  const rename = vi.fn()
  await registry.configure([
    projectNaming,
    contribute(homeProjectEntriesFacet, () => ({
      source: 'local' as const,
      status: 'local' as const,
      localProjectPath: '/project',
      name: 'untitled-12345678',
      title,
      readWriteAccess: true,
    })),
    provide(homeProjectActionsService, {
      rename,
      canRename: () => true,
    } as unknown as HomeProjectActionsService),
  ])
  const group = registry.observe(projectCommandsFacet).value[0]({
    opening,
    activeGroup: () => undefined,
    isCurrent: () => true,
    confirm: () => false,
    getApiToken: () => '',
  })
  const request = (name = 'Sink faucet') =>
    group.execute({
      command_id: 'project.describe',
      arguments: { title: name },
    })
  return {
    group,
    title,
    request,
    rename,
    renameManually: () =>
      projects.updateMetadata(opening, { title: 'Chosen title' }),
  }
}

it('allows one rename only for the prompt that created this project', async () => {
  const { group, title, request, rename } = await start()
  expect(await request()).toBeInstanceOf(ClientCommandError)
  expect(group.beginTurn?.({ initialTitle: title })).toContain(
    'project.describe'
  )
  expect(await request('../invalid')).toBeInstanceOf(ClientCommandError)
  await Promise.all([request(), request()])
  expect(rename).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ localProjectPath: '/project' }),
    'Sink faucet',
    { notify: false }
  )
})

it('preserves a manual title even if the library still shows the original name', async () => {
  const { group, title, request, rename, renameManually } = await start()
  group.beginTurn?.({ initialTitle: title })
  renameManually()
  expect(await request()).toBeInstanceOf(ClientCommandError)
  expect(rename).not.toHaveBeenCalled()
})

it('expires unused permission before a follow-up', async () => {
  const { group, title, request, rename } = await start()
  group.beginTurn?.({ initialTitle: title })
  expect(group.beginTurn?.()).toBeUndefined()
  expect(await request()).toBeInstanceOf(ClientCommandError)
  expect(rename).not.toHaveBeenCalled()
})
