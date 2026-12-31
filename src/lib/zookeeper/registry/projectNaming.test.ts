import { Registry, contribute, provide, factory } from 'plankton'
import { it, expect, onTestFinished, vi } from 'vitest'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import {
  homeProjectActionsService,
  homeProjectEntriesFacet,
  type HomeProjectActionsService,
} from '@src/registry/contracts/homeProjects'
import { turnCommandsFacet } from '@src/lib/clientCommands/registry/contract'
import { signal } from '@preact/signals-core'
import { projectNaming } from '@src/lib/zookeeper/registry/projectNaming'
import { ClientCommandError } from '@src/lib/clientCommands/transport'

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
  const busy = signal(true),
    answering = signal(false)
  let grant: () => void = () => {}
  await registry.configure([
    factory({
      dependencies: { naming: projectNaming },
      create({ naming }) {
        grant = () => {
          naming.allow(opening, title, { busy, answering })
          answering.value = true
        }
        return { items: [] }
      },
    }),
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
  const command = registry.get(turnCommandsFacet)[0]
  const request = (name = 'Sink faucet') =>
    command.execute({
      opening,
      args: { title: name },
      turn: new AbortController().signal,
      requestId: 'id',
      projectId: 'project',
      confirm: () => false,
      getApiToken: () => '',
      isCurrent: () => true,
    })
  return {
    grant,
    answering,
    request,
    rename,
    renameManually: () =>
      projects.updateMetadata(opening, { title: 'Chosen title' }),
  }
}

it('allows one rename only for the prompt that created this project', async () => {
  const { grant, request, rename } = await start()
  expect(await request()).toBeInstanceOf(ClientCommandError)
  grant()
  expect(await request('../invalid')).toBeInstanceOf(ClientCommandError)
  await Promise.all([request(), request()])
  expect(rename).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ localProjectPath: '/project' }),
    'Sink faucet',
    { notify: false }
  )
})

it('preserves a manual title even if the library still shows the original name', async () => {
  const { grant, request, rename, renameManually } = await start()
  grant()
  renameManually()
  expect(await request()).toBeInstanceOf(ClientCommandError)
  expect(rename).not.toHaveBeenCalled()
})

it('expires unused permission before a follow-up', async () => {
  const { grant, answering, request, rename } = await start()
  grant()
  answering.value = false
  answering.value = true
  expect(await request()).toBeInstanceOf(ClientCommandError)
  expect(rename).not.toHaveBeenCalled()
})
