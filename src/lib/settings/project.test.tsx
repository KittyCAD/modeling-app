import { posix } from 'node:path'
import fsZds from '@src/lib/fs-zds'
import { openProjectSession } from '@src/lib/projectSession/next/openProjectSession'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import * as projectFiles from '@src/lib/projectSession/next/utils'
import type { Setting } from '@src/lib/settings/Setting'
import { SettingsFieldInput } from '@src/lib/settings/components/SettingsFieldInput'
import {
  testNavigation,
  TestView,
  TestDialog,
} from '@src/test-setup/navigation'
import { act, fireEvent, render } from '@testing-library/react'
import { Themes } from '@src/lib/theme'
import { MachineManager } from '@src/lib/MachineManager'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { createSettings } from '@src/lib/settings/initialSettings'
import { prepareProjectSettings } from '@src/lib/settings/project'
import * as settingsUtils from '@src/lib/settings/settingsUtils'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { commandBarMachine } from '@src/machines/commandBarMachine'
import { settingsMachine } from '@src/machines/settingsMachine'
import { afterEach, expect, it, vi } from 'vitest'
import { createActor, fromCallback, fromPromise, waitFor } from 'xstate'

const stop: (() => void)[] = []
afterEach(() => {
  stop.splice(0).forEach((dispose) => dispose())
  vi.restoreAllMocks()
})

async function setup() {
  const initial = createSettings()
  const wasmInstancePromise = new Promise<ModuleType>(() => {})
  const commands = createActor(commandBarMachine, {
    input: {
      commands: [],
      wasmInstancePromise,
      machineManager: new MachineManager(),
    },
  }).start()
  const actor = createActor(
    settingsMachine.provide({
      actors: {
        loadUserSettings: fromPromise(async () => initial),
        registerCommands: fromCallback(() => {}),
        watchSystemTheme: fromCallback(() => {}),
      },
    }),
    {
      input: {
        ...initial,
        commandBarActor: commands,
        wasmInstancePromise,
        fileOperations: testFileOperations,
        defaultProjectLibraries: [],
        projectLibrarySettingDefaultPolicies: [],
        extensionSettings: {},
      },
    }
  ).start()
  stop.push(
    () => actor.stop(),
    () => commands.stop()
  )
  await waitFor(actor, (state) => state.matches('idle'))
  vi.spyOn(settingsUtils, 'saveSettings').mockResolvedValue(undefined)
  return actor
}
const target = { name: 'Part', path: '/projects/part', readWriteAccess: true }

it('logs a project load failure before replaying queued edits', async () => {
  const actor = await setup()
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(settingsUtils, 'loadAndValidateSettings').mockRejectedValueOnce(
    'Invalid TOML with private project data'
  )
  actor.send({ type: 'load.project', project: target })
  actor.send({
    type: 'set.modeling.defaultUnit',
    data: { level: 'user', value: 'in' },
  })
  await waitFor(actor, (state) => state.matches('idle'))

  expect(log).toHaveBeenCalledExactlyOnceWith('Error loading project settings')
  expect(log).toHaveBeenCalledBefore(vi.mocked(settingsUtils.saveSettings))
  expect(actor.getSnapshot().context.modeling.defaultUnit.user).toBe('in')
  expect(actor.getSnapshot().context.deferredEvents).toEqual([])
})

it('keeps cancelled project loads quiet', async () => {
  const actor = await setup()
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const controller = new AbortController()
  controller.abort(new Error('Project closed'))
  vi.spyOn(settingsUtils, 'loadAndValidateSettings')
    .mockRejectedValueOnce(controller.signal.reason)
    .mockRejectedValueOnce(new DOMException('Superseded', 'AbortError'))

  actor.send({
    type: 'load.project',
    project: { ...target, signal: controller.signal },
  })
  await waitFor(actor, (state) => state.matches('idle'))
  actor.send({ type: 'load.project', project: target })
  await waitFor(actor, (state) => state.matches('idle'))
  expect(log).not.toHaveBeenCalled()
})

it('applies loaded settings to a project session while keeping newer user edits', async () => {
  const actor = await setup()
  let finishRead!: (settings: ReturnType<typeof createSettings>) => void
  const reading = new Promise<ReturnType<typeof createSettings>>((resolve) => {
    finishRead = resolve
  })
  const prepared = prepareProjectSettings(
    actor,
    target,
    () => reading,
    new AbortController().signal
  )
  actor.send({ type: 'set.app.theme', data: { level: 'user', value: 'dark' } })
  await waitFor(actor, (state) => state.matches('idle'))
  const loaded = createSettings()
  loaded.modeling.defaultUnit.project = 'in'
  loaded.app.theme.user = Themes.Light
  finishRead(loaded)
  const pending = await prepared
  expect(
    actor.getSnapshot().context.modeling.defaultUnit.project
  ).toBeUndefined()
  const session = new AbortController()
  expect(pending.applyToSession(session.signal)).toBeUndefined()
  expect(actor.getSnapshot().context.app.theme.user).toBe('dark')
  expect(actor.getSnapshot().context.modeling.defaultUnit.current).toBe('in')
  session.abort()
  expect(
    actor.getSnapshot().context.modeling.defaultUnit.project
  ).toBeUndefined()
  expect(actor.getSnapshot().context.app.theme.user).toBe('dark')
})

it('does not apply settings whose navigation was cancelled during the read', async () => {
  const actor = await setup()
  const navigation = new AbortController()
  let finishRead!: (settings: ReturnType<typeof createSettings>) => void
  const reading = new Promise<ReturnType<typeof createSettings>>((resolve) => {
    finishRead = resolve
  })
  const pending = prepareProjectSettings(
    actor,
    target,
    () => reading,
    navigation.signal
  )
  navigation.abort()
  finishRead(createSettings())
  await expect(pending).rejects.toBeInstanceOf(Error)
  expect(actor.getSnapshot().context.currentProject).toBeUndefined()
})

it('keeps a replacement project when the previous project session closes', async () => {
  const actor = await setup()
  const first = new AbortController()
  const second = new AbortController()
  const initial = await prepareProjectSettings(
    actor,
    target,
    async () => createSettings(),
    new AbortController().signal
  )
  initial.applyToSession(first.signal)
  const loaded = createSettings()
  loaded.modeling.defaultUnit.project = 'ft'
  const replacement = await prepareProjectSettings(
    actor,
    { ...target, path: '/projects/second' },
    async () => loaded,
    new AbortController().signal
  )
  replacement.applyToSession(second.signal)
  first.abort()
  expect(actor.getSnapshot().context.currentProject?.path).toBe(
    '/projects/second'
  )
  expect(actor.getSnapshot().context.modeling.defaultUnit.current).toBe('ft')
})

it('saves project edits using the captured path and project session lifetime', async () => {
  const actor = await setup()
  const session = new AbortController()
  const prepared = await prepareProjectSettings(
    actor,
    target,
    async () => createSettings(),
    new AbortController().signal
  )
  prepared.applyToSession(session.signal)
  actor.send({
    type: 'set.modeling.defaultUnit',
    data: { level: 'project', value: 'in' },
  })
  await waitFor(actor, (state) => state.matches('idle'))
  expect(settingsUtils.saveSettings).toHaveBeenLastCalledWith(
    testFileOperations,
    expect.any(Promise),
    expect.objectContaining({
      modeling: expect.objectContaining({
        defaultUnit: expect.objectContaining({ project: 'in' }),
      }),
    }),
    {},
    '/projects/part',
    session.signal
  )
})

it('loads read-only project values without allowing project edits or resets', async () => {
  const actor = await setup()
  const loaded = createSettings()
  loaded.modeling.defaultUnit.project = 'in'
  const prepared = await prepareProjectSettings(
    actor,
    { ...target, readWriteAccess: false },
    async () => loaded,
    new AbortController().signal
  )
  prepared.applyToSession(new AbortController().signal)
  actor.send({
    type: 'set.modeling.defaultUnit',
    data: { level: 'project', value: 'mm' },
  })
  await waitFor(actor, (state) => state.matches('idle'))
  actor.send({ type: 'Reset settings', level: 'project' })
  await waitFor(actor, (state) => state.matches('idle'))
  expect(actor.getSnapshot().context.modeling.defaultUnit.current).toBe('in')
  expect(settingsUtils.saveSettings).not.toHaveBeenCalled()
})

it('rejects prepared settings after their settings actor has been disposed', async () => {
  const actor = await setup()
  const prepared = await prepareProjectSettings(
    actor,
    target,
    async () => createSettings(),
    new AbortController().signal
  )
  actor.stop()
  expect(prepared.applyToSession(new AbortController().signal)).toBeInstanceOf(
    Error
  )
})

it('keeps both grid settings when a user save starts while opening the editor', async () => {
  const actor = await setup()
  const projects = createProjectSessionService(testFileOperations)
  const { path, name } = target
  vi.spyOn(fsZds, 'relative').mockImplementation(posix.relative.bind(posix))
  vi.spyOn(fsZds, 'join').mockImplementation(posix.join.bind(posix))
  vi.spyOn(projectFiles, 'readProject').mockResolvedValue({
    contents: {
      path,
      name,
      children: [
        { name: 'main.kcl', path: path + '/main.kcl', children: null },
      ],
    },
    metadata: { title: name, readWriteAccess: true },
  })
  const loaded = createSettings()
  loaded.modeling.showSketchGrid.project = true
  const saving = Promise.withResolvers<undefined>()
  vi.mocked(settingsUtils.saveSettings).mockReturnValue(saving.promise)
  const opening = openProjectSession(
    { type: 'local', path },
    { kind: 'entrypoint' },
    new AbortController().signal,
    {
      projects,
      files: testFileOperations,
      ownsServices: () => true,
      libraries: () => [],
      prepare: (project, signal) =>
        prepareProjectSettings(actor, project, async () => loaded, signal),
      closeLegacyProject: vi.fn(),
      openEditor: async () => {
        actor.send({
          type: 'set.modeling.fixedSizeGrid',
          data: { level: 'user', value: false },
        })
        return undefined
      },
    }
  )
  const [session] = await Promise.all([
    opening,
    vi.waitFor(() => {
      expect(settingsUtils.saveSettings).toHaveBeenCalled()
      expect(projects.currentSession.peek()).toBeUndefined()
      saving.resolve(undefined)
    }),
  ])
  expect(session).toBe(projects.currentSession.peek())
  const { modeling } = actor.getSnapshot().context
  expect(modeling.showSketchGrid.current).toBe(true)
  expect(modeling.fixedSizeGrid.current).toBe(false)
})

it('waits for a pending save before reading the same project again', async () => {
  const actor = await setup()
  const session = new AbortController()
  const first = await prepareProjectSettings(
    actor,
    target,
    async () => createSettings(),
    new AbortController().signal
  )
  first.applyToSession(session.signal)
  let savedUnit: 'mm' | 'in' = 'mm'
  const saving = Promise.withResolvers<undefined>()
  vi.mocked(settingsUtils.saveSettings).mockImplementation(async () => {
    await saving.promise
    savedUnit = 'in'
  })
  actor.send({
    type: 'set.modeling.defaultUnit',
    data: { level: 'project', value: 'in' },
  })
  const next = prepareProjectSettings(
    actor,
    target,
    async () => {
      const loaded = createSettings()
      loaded.modeling.defaultUnit.project = savedUnit
      return loaded
    },
    new AbortController().signal
  )
  saving.resolve(undefined)
  const prepared = await next
  expect(prepared.applyToSession(new AbortController().signal)).toBeUndefined()
  expect(actor.getSnapshot().context.modeling.defaultUnit.current).toBe('in')
})

it('rereads a project if a save starts while its settings are being loaded', async () => {
  const actor = await setup()
  const first = await prepareProjectSettings(
    actor,
    target,
    async () => createSettings(),
    new AbortController().signal
  )
  first.applyToSession(new AbortController().signal)
  const startedReading = Promise.withResolvers<undefined>()
  const firstRead = Promise.withResolvers<ReturnType<typeof createSettings>>()
  const saving = Promise.withResolvers<undefined>()
  let savedUnit: 'mm' | 'in' = 'mm'
  vi.mocked(settingsUtils.saveSettings).mockImplementation(async () => {
    await saving.promise
    savedUnit = 'in'
  })
  let reads = 0
  const next = prepareProjectSettings(
    actor,
    target,
    async () => {
      if (++reads === 1) {
        startedReading.resolve(undefined)
        return firstRead.promise
      }
      const loaded = createSettings()
      loaded.modeling.defaultUnit.project = savedUnit
      return loaded
    },
    new AbortController().signal
  )
  await startedReading.promise
  actor.send({
    type: 'set.modeling.defaultUnit',
    data: { level: 'project', value: 'in' },
  })
  firstRead.resolve(createSettings())
  saving.resolve(undefined)
  const prepared = await next
  expect(prepared.applyToSession(new AbortController().signal)).toBeUndefined()
  expect(actor.getSnapshot().context.modeling.defaultUnit.current).toBe('in')
})

it('refuses a prepared snapshot if the same project was edited before publication', async () => {
  const actor = await setup()
  const first = await prepareProjectSettings(
    actor,
    target,
    async () => createSettings(),
    new AbortController().signal
  )
  first.applyToSession(new AbortController().signal)
  const prepared = await prepareProjectSettings(
    actor,
    target,
    async () => createSettings(),
    new AbortController().signal
  )
  actor.send({
    type: 'set.modeling.defaultUnit',
    data: { level: 'project', value: 'in' },
  })
  await waitFor(actor, (state) => state.matches('idle'))
  expect(prepared.applyToSession(new AbortController().signal)).toBeInstanceOf(
    Error
  )
  expect(actor.getSnapshot().context.modeling.defaultUnit.current).toBe('in')
})

it('keeps later user defaults without treating unchanged project overrides as stale', async () => {
  const actor = await setup()
  const load = async () => {
    const settings = createSettings()
    settings.modeling.defaultUnit.project = 'mm'
    return settings
  }
  const first = await prepareProjectSettings(
    actor,
    target,
    load,
    new AbortController().signal
  )
  first.applyToSession(new AbortController().signal)
  const prepared = await prepareProjectSettings(
    actor,
    target,
    load,
    new AbortController().signal
  )
  actor.send({
    type: 'set.modeling.defaultUnit',
    data: { level: 'user', value: 'in' },
  })
  await waitFor(actor, (state) => state.matches('idle'))
  expect(prepared.applyToSession(new AbortController().signal)).toBeUndefined()
  expect(actor.getSnapshot().context.modeling.defaultUnit.user).toBe('in')
  expect(actor.getSnapshot().context.modeling.defaultUnit.current).toBe('mm')
})

const useApp = vi.fn()
vi.mock('@src/lib/boot', () => ({ useApp: () => useApp() }))

it('saves a focused project edit to its owner before Back applies another project', async ({
  onTestFinished,
}) => {
  const actor = await setup()
  useApp.mockReturnValue({
    settings: {
      actor,
      send: actor.send.bind(actor),
      useSettings: () => actor.getSnapshot().context,
    },
  })
  async function load(path: string) {
    const prepared = await prepareProjectSettings(
      actor,
      { ...target, path },
      async () => createSettings(),
      new AbortController().signal
    )
    expect(
      prepared.applyToSession(new AbortController().signal)
    ).toBeUndefined()
  }
  await load('/projects/A')
  const router = testNavigation(
    [
      {
        path: '/project/A',
        element: <TestDialog />,
        dialogs: {
          settings: (
            <SettingsFieldInput
              category="modeling"
              settingName="majorGridSpacing"
              settingsLevel="project"
              setting={
                actor.getSnapshot().context.modeling
                  .majorGridSpacing as Setting<unknown>
              }
            />
          ),
        },
      },
      {
        path: '/project/B',
        loader: async () => {
          await load('/projects/B')
          return undefined
        },
        element: <p>Project B</p>,
      },
    ],
    { initialEntries: ['/project/B', '/project/A?settings=project'] }
  )
  onTestFinished(() => router.dispose())
  const view = render(<TestView router={router} />)
  onTestFinished(() => view.unmount())
  const field = view.getByRole('spinbutton')
  field.focus()
  fireEvent.change(field, { target: { value: '42' } })
  expect(settingsUtils.saveSettings).not.toHaveBeenCalled()
  await act(() => router.navigate(-1))
  await view.findByText('Project B')
  expect(settingsUtils.saveSettings).toHaveBeenCalledTimes(1)
  const saved = vi.mocked(settingsUtils.saveSettings).mock.calls[0]
  expect(saved[4]).toBe('/projects/A')
  expect(saved[2].modeling.majorGridSpacing.project).toBe(42)
  expect(
    actor.getSnapshot().context.modeling.majorGridSpacing.project
  ).toBeUndefined()
})
