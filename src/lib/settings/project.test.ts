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

it('publishes the loaded project settings with an opening while keeping newer user edits', async () => {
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
  const opening = new AbortController()
  expect(pending.publishForOpening(opening.signal)).toBeUndefined()
  expect(actor.getSnapshot().context.app.theme.user).toBe('dark')
  expect(actor.getSnapshot().context.modeling.defaultUnit.current).toBe('in')
  opening.abort()
  expect(
    actor.getSnapshot().context.modeling.defaultUnit.project
  ).toBeUndefined()
  expect(actor.getSnapshot().context.app.theme.user).toBe('dark')
})

it('does not publish settings whose navigation was cancelled during the read', async () => {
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

it('keeps a replacement project when the previous opening closes', async () => {
  const actor = await setup()
  const first = new AbortController()
  const second = new AbortController()
  const initial = await prepareProjectSettings(
    actor,
    target,
    async () => createSettings(),
    new AbortController().signal
  )
  initial.publishForOpening(first.signal)
  const loaded = createSettings()
  loaded.modeling.defaultUnit.project = 'ft'
  const replacement = await prepareProjectSettings(
    actor,
    { ...target, path: '/projects/second' },
    async () => loaded,
    new AbortController().signal
  )
  replacement.publishForOpening(second.signal)
  first.abort()
  expect(actor.getSnapshot().context.currentProject?.path).toBe(
    '/projects/second'
  )
  expect(actor.getSnapshot().context.modeling.defaultUnit.current).toBe('ft')
})

it('saves project edits against the captured path and revocable opening', async () => {
  const actor = await setup()
  const opening = new AbortController()
  const prepared = await prepareProjectSettings(
    actor,
    target,
    async () => createSettings(),
    new AbortController().signal
  )
  prepared.publishForOpening(opening.signal)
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
    opening.signal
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
  prepared.publishForOpening(new AbortController().signal)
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
  expect(
    prepared.publishForOpening(new AbortController().signal)
  ).toBeInstanceOf(Error)
})
