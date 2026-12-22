import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { projectRouteCommands } from '@src/lib/projectSession/registry/routeCommands'
import { commandsFacet } from '@src/registry/contracts/commands'
import { routerService } from '@src/registry/contracts/router'
import { createRouterRegistryService } from '@src/registry/extensions/router'
import { factory, provide, Registry } from 'plankton'
import { afterEach, expect, it, vi } from 'vitest'

let registry: Registry | undefined
afterEach(async () => {
  await registry?.dispose()
  registry = undefined
})

async function setup(path: string) {
  const projects = createProjectSessionService(testFileOperations)
  const router = createRouterRegistryService()
  const navigate = vi.fn()
  router.seed({
    location: {
      pathname: path,
      search: '',
      hash: '',
      key: 'test',
      state: null,
    },
    navigate,
  })
  registry = new Registry()
  await registry.configure([
    factory({ create: () => ({ items: [provide(routerService, router)] }) }),
    projectRouteCommands(projects),
  ])
  const openProject = (title: string) =>
    projects.openProject({
      contents: { name: title, path: `/projects/${title}`, children: [] },
      metadata: { title, readWriteAccess: true },
    })
  const command = (name: string) => {
    const found = registry
      ?.get(commandsFacet)
      .find((command) => command.name === name)
    if (!found) throw new Error(`Missing command: ${name}`)
    return found
  }
  return { projects, router, navigate, openProject, command }
}

it.each(['/project/cloud-id', '/local/%2Fprojects%2Fpart'])(
  'registers dialog commands against the current project route %s',
  async (base) => {
    const { command, openProject, navigate, router, projects } =
      await setup(base)
    expect(command('Go to Settings').hideFromSearch).toBe(true)
    openProject('Part')
    for (const [name, suffix] of [
      ['Go to Settings', '/settings'],
      ['Go to Telemetry', '/telemetry'],
    ]) {
      router.setLocation({
        pathname: base + '/settings',
        search: '?tab=plugins',
        hash: '',
        key: 'next',
        state: null,
      })
      expect(command(name).disabled).toBe(false)
      command(name).onSubmit()
      expect(navigate).toHaveBeenLastCalledWith(
        base + suffix,
        suffix === '/settings'
          ? expect.objectContaining({ replace: true })
          : undefined
      )
    }
    projects.closeProject()
    expect(command('Go to Telemetry').hideFromSearch).toBe(true)
  }
)

it('rejects a palette command captured before switching projects', async () => {
  const { command, openProject, navigate } = await setup('/project/first')
  openProject('First')
  const pendingCommand = command('Go to Settings')
  openProject('Second')
  expect(pendingCommand.onSubmit()).toBeInstanceOf(Error)
  expect(navigate).not.toHaveBeenCalled()
})

it.each([
  ['/project/cloud-id', 'Go to Settings', '/settings'],
  ['/local/%2Fprojects%2Fpart', 'Go to Settings', '/settings'],
  ['/project/cloud-id', 'Go to Telemetry', '/telemetry'],
  ['/local/%2Fprojects%2Fpart', 'Go to Telemetry', '/telemetry'],
])('keeps %s active when %s is submitted again', async (base, name, suffix) => {
  const { command, openProject, navigate, router } = await setup(base + suffix)
  openProject('Part')
  router.setLocation({
    pathname: base + suffix,
    search: '?pool=existing',
    hash: '',
    key: 'dialog',
    state: null,
  })
  expect(command(name).onSubmit()).not.toBeInstanceOf(Error)
  expect(navigate).not.toHaveBeenCalled()
})
