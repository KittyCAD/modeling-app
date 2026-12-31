import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { signal } from '@preact/signals-core'
import { Registry } from 'plankton'
import { beforeAll, expect, it, onTestFinished, vi } from 'vitest'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { createArrangement } from '@src/lib/workspaces/layout'
import { area } from '@src/lib/workspaces/presets'
import { createApplicationActivity } from '@src/lib/zookeeper/applicationActivity'
import { connectApplication } from '@src/lib/zookeeper/applicationAutomation'
import { ClientCommandError } from '@src/lib/zookeeper/clientCommands'
import { applicationInputs } from '@src/lib/zookeeper/registry/applicationInputs'
import type { ProjectClientCommands } from '@src/lib/zookeeper/registry/contract'

beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
})

const path = 'tools/angle.zds.ts'
async function chat(saved = true) {
  const root = await mkdtemp(join(tmpdir(), 'plugin-review-'))
  const registry = new Registry()
  const projects = createProjectSessionService(testFileOperations)
  onTestFinished(async () => {
    projects.closeProject()
    await registry.dispose()
    await rm(root, { recursive: true, force: true })
  })
  await mkdir(join(root, 'tools'))
  await writeFile(join(root, path), 'export default {}')
  const opening = projects.openProject({
    contents: { name: 'Demo', path: root, children: [] },
    metadata: { title: 'Demo', readWriteAccess: true },
  })
  const publish = () =>
    projects.applyFileMutation(opening, {
      type: 'created',
      path: join(root, path),
    })
  if (saved) publish()
  const enabled = signal(true)
  const file = signal('main.kcl')
  const openFile = vi.fn(() => {
    file.value = path
  })
  const arrangement = createArrangement({
    id: 'personalPlugins',
    label: 'Plugins',
    defaultScope: 'project',
    defaultVersion: 1,
    layout: area('review', 'file', 'personalPlugins.builder'),
  })
  const connect = vi.fn<ProjectClientCommands['connect']>(() => ({
    advertise: vi.fn(),
    handleRequest: vi.fn(),
  }))
  const transport = connectApplication(
    { connect },
    {
      inputs: {
        ...applicationInputs(registry),
        pluginReview: () =>
          enabled.value
            ? { openFile, file: file.value, workspace: 'personalPlugins' }
            : undefined,
        arrangement: () => arrangement,
      },
      projects,
      opening,
      files: testFileOperations,
      accountId: signal('account'),
      activity: createApplicationActivity(),
      activeGroup: () => undefined,
      isCurrent: () => true,
      getApiToken: () => '',
      confirm: () => false,
      conversationId: () => 'chat',
      isResponding: () => true,
      resume: vi.fn(),
    }
  )
  await transport.prepareTurn?.('turn', 'chat')
  const { automation } = connect.mock.calls[0][0]
  const review = (args: Record<string, unknown>) =>
    automation?.execute?.(
      { command_id: 'plugins.reviewInstall', arguments: args },
      vi.fn(),
      () => true
    )
  return { review, enabled, automation, openFile, root, projects, publish }
}

it('opens review for a saved project file without claiming installation', async () => {
  const { review, openFile, root, automation } = await chat()
  expect(
    automation?.commands?.find((c) => c.id === 'plugins.reviewInstall')
      ?.input_schema
  ).toEqual({
    type: 'object',
    properties: { path: { type: 'string' } },
    required: ['path'],
    additionalProperties: false,
  })
  expect(await review({ path })).toEqual({ outcome: 'review_opened' })
  expect(openFile).toHaveBeenCalledWith(join(root, path), {
    workspace: 'personalPlugins',
  })
})
it('rejects other files, extra grants and a disabled plugin host', async () => {
  const { review, enabled, automation, openFile } = await chat()
  for (const args of [
    { path: 'main.kcl' },
    { path: '../angle.zds.ts' },
    { path, grants: ['ui.notify'] },
  ]) {
    expect(await review(args)).toBeInstanceOf(ClientCommandError)
  }
  enabled.value = false
  expect(
    automation?.commands?.some((c) => c.id === 'plugins.reviewInstall')
  ).toBe(false)
  expect(await review({ path })).toBeInstanceOf(ClientCommandError)
  expect(openFile).not.toHaveBeenCalled()
})
it('does not navigate after the originating project closes', async () => {
  const { review, projects, openFile } = await chat()
  const pending = review({ path })
  projects.closeProject()
  expect(await pending).toBeInstanceOf(ClientCommandError)
  expect(openFile).not.toHaveBeenCalled()
})

it('waits for the project tree when a file arrives just after review', async () => {
  const { review, openFile, publish } = await chat(false)
  const pending = review({ path })
  expect(openFile).not.toHaveBeenCalled()
  publish()
  expect(await pending).toEqual({ outcome: 'review_opened' })
  expect(openFile).toHaveBeenCalledOnce()
})

it('times out without opening another file when a write never arrives', async () => {
  const { review, openFile } = await chat()
  vi.useFakeTimers()
  try {
    const pending = review({ path: 'missing.zds.js' })
    await vi.advanceTimersByTimeAsync(4000)
    expect(await pending).toBeInstanceOf(ClientCommandError)
    expect(openFile).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})
